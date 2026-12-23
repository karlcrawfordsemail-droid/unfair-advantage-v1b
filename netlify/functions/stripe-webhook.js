// Stripe calls this when someone pays, renews, or cancels.
// Env: STRIPE_WEBHOOK_SECRET (whsec_...), STRIPE_SECRET_KEY.
// Events to send: checkout.session.completed, invoice.paid,
//   customer.subscription.updated, customer.subscription.deleted, charge.refunded
import { getStore } from "@netlify/blobs";
import { notifyOwner } from "../lib/notify.js";
import { getJSON, accountKey, customerKey, cleanEmail, planFromPrice, PACK_SIZE, PACK_DAYS } from "../lib/allowance.js";
import { recordShare, reverseShare } from "../lib/shops.js";
import { stripe, verifySignature, periodEnd } from "../lib/stripe.js";

async function findEmail(customerId, fallbackEmail) {
  if (customerId) {
    const m = await getJSON(getStore({ name: "accounts", consistency: "strong" }), customerKey(customerId));
    if (m && m.email) return m.email;
  }
  return cleanEmail(fallbackEmail);
}

async function update(email, fields, customerId) {
  if (!email) return;
  const accounts = getStore({ name: "accounts", consistency: "strong" });
  const key = accountKey(email);
  const acct = (await getJSON(accounts, key)) || { email, created: new Date().toISOString(), freeUsed: 0 };
  await accounts.setJSON(key, { ...acct, ...fields, updated: new Date().toISOString() });
  if (customerId) await accounts.setJSON(customerKey(customerId), { email });
}

// If the refunded payment earned a shop a share, take the share back.
async function undoShare(charge, acct) {
  if (!acct || !acct.shop || !acct.shop.share) return;
  let invoice = charge.invoice || null;
  if (!invoice) {
    try {
      const l = await stripe("GET", "/invoice_payments", { payment: { type: "payment_intent", payment_intent: charge.payment_intent }, limit: 1 });
      invoice = (l && l.data && l.data[0] && l.data[0].invoice) || null;
    } catch { /* not an invoice payment, or not available: match by payment instead */ }
  }
  await reverseShare(acct, { chargeId: charge.id, pi: charge.payment_intent, invoice, full: !!charge.refunded });
}

export default async (req) => {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("stripe-signature"), process.env.STRIPE_WEBHOOK_SECRET)) {
    return new Response("bad signature", { status: 400 });
  }
  const event = JSON.parse(raw);
  const events = getStore({ name: "stripe-events", consistency: "strong" });
  if (await getJSON(events, event.id)) return new Response("already handled");

  try {
    const o = event.data.object;
    if (event.type === "checkout.session.completed" && o.mode === "payment" && o.metadata && o.metadata.kind === "pack10") {
      // 10-Pack bought: add 10 valuations, good for 12 months. Each payment adds once.
      if (o.payment_status === "paid") {
        const email = cleanEmail(o.client_reference_id) || await findEmail(o.customer, o.customer_details && o.customer_details.email);
        const acct = email ? await getJSON(getStore({ name: "accounts", consistency: "strong" }), accountKey(email)) : null;
        const packs = (acct && acct.packs) || [];
        if (email && !packs.some((p) => p.id === o.id)) {
          const fields = { packs: [...packs, { id: o.id, pi: o.payment_intent || null, total: PACK_SIZE, used: 0, bought: new Date().toISOString(), expires: new Date(Date.now() + PACK_DAYS * 86400000).toISOString() }] };
          if (o.customer) fields.customerId = (acct && acct.customerId) || o.customer;
          await update(email, fields, o.customer || null);
          await recordShare(email, acct, { kind: "pack10", id: o.id, amount: o.amount_total, pi: o.payment_intent });
          await notifyOwner("Purchase: 10 valuations ($4.99)", email);
        }
      }
    } else if (event.type === "checkout.session.completed" && o.mode === "subscription") {
      const email = cleanEmail(o.client_reference_id) || await findEmail(o.customer, o.customer_details && o.customer_details.email);
      const sub = o.subscription ? await stripe("GET", "/subscriptions/" + o.subscription) : null;
      const subPrice = sub && sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].price && sub.items.data[0].price.id;
      await update(email, {
        customerId: o.customer, subscriptionId: o.subscription, plan: planFromPrice(subPrice),
        status: sub ? sub.status : "active", periodEnd: periodEnd(sub),
        cancelAtPeriodEnd: !!(sub && sub.cancel_at_period_end),
      }, o.customer);
      await notifyOwner("New subscription: " + planFromPrice(subPrice), email);
    } else if (event.type === "invoice.paid") {
      const email = await findEmail(o.customer, o.customer_email);
      const acct = email ? await getJSON(getStore({ name: "accounts", consistency: "strong" }), accountKey(email)) : null;
      const line = o.lines && o.lines.data && o.lines.data[0];
      const subId = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription) || (acct && acct.subscriptionId);
      const linePrice = line && ((line.price && line.price.id) || (line.pricing && line.pricing.price_details && line.pricing.price_details.price));
      // Only the start of a new billing month resets the count. Stripe marks a
      // renewal "subscription_cycle" and the first payment "subscription_create".
      // A mid-month plan change (upgrade or downgrade) also pays an invoice, but
      // Stripe marks it "subscription_update" — that must NOT reset the count, or
      // the person would get a whole fresh allotment on top of what they've used.
      const newPeriod = o.billing_reason === "subscription_cycle" || o.billing_reason === "subscription_create";
      if (subId && newPeriod && (!acct || acct.lastInvoiceId !== o.id)) {
        await update(email, {
          customerId: o.customer, subscriptionId: subId, plan: planFromPrice(linePrice), status: "active",
          periodUsed: 0, lastInvoiceId: o.id,
          periodEnd: line && line.period && line.period.end ? new Date(line.period.end * 1000).toISOString() : (acct && acct.periodEnd) || null,
        }, o.customer);
      }
      if (email && subId && newPeriod) await recordShare(email, acct, { kind: planFromPrice(linePrice), id: o.id, amount: o.amount_paid, pi: o.payment_intent });
    } else if (event.type === "customer.subscription.updated") {
      const email = await findEmail(o.customer, o.metadata && o.metadata.email);
      const itemPrice = o.items && o.items.data && o.items.data[0] && o.items.data[0].price && o.items.data[0].price.id;
      const fields = { subscriptionId: o.id, status: o.status, periodEnd: periodEnd(o), cancelAtPeriodEnd: !!o.cancel_at_period_end };
      if (itemPrice) fields.plan = planFromPrice(itemPrice);
      await update(email, fields, o.customer);
    } else if (event.type === "charge.refunded" && o.refunded && o.payment_intent) {
      // A 10-Pack refunded in full (from the app or the Stripe Dashboard): take its valuations back.
      const email = await findEmail(o.customer, o.billing_details && o.billing_details.email);
      const accounts = getStore({ name: "accounts", consistency: "strong" });
      const acct = email ? await getJSON(accounts, accountKey(email)) : null;
      if (acct && acct.packs && acct.packs.length) {
        let packId = (acct.packs.find((p) => p.pi === o.payment_intent) || {}).id;
        if (!packId) {
          const list = await stripe("GET", "/checkout/sessions", { payment_intent: o.payment_intent, limit: 1 });
          packId = list && list.data && list.data[0] && list.data[0].id;
        }
        if (packId && acct.packs.some((p) => p.id === packId)) {
          await update(email, { packs: acct.packs.map((p) => (p.id === packId ? { ...p, pi: o.payment_intent, refunded: true, used: p.total, refundedAt: p.refundedAt || new Date().toISOString() } : p)) });
        }
      }
      await undoShare(o, acct);
    } else if (event.type === "charge.refunded" && o.payment_intent) {
      // Partly refunded: only the shop's share needs a look.
      const email = await findEmail(o.customer, o.billing_details && o.billing_details.email);
      await undoShare(o, email ? await getJSON(getStore({ name: "accounts", consistency: "strong" }), accountKey(email)) : null);
    } else if (event.type === "customer.subscription.deleted") {
      const email = await findEmail(o.customer, o.metadata && o.metadata.email);
      await update(email, { status: "canceled", plan: "none", cancelAtPeriodEnd: false }, o.customer);
      await notifyOwner("Subscription ended", email);
    }
    await events.setJSON(event.id, { type: event.type, at: new Date().toISOString() });
    return new Response("ok");
  } catch (e) {
    console.log("webhook error", event.type, String(e));
    return new Response("error", { status: 500 }); // Stripe will retry
  }
};
