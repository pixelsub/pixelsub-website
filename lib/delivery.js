// Who delivers an order line.
//   personal -> delivered automatically through the bot API
//   shared   -> an admin delivers it by hand from the admin panel
//
// Every product is delivered by the bot by default. Each plan can switch that
// with its own "Delivery" setting in the admin panel: auto (bot) or manual.

const PLAN_DELIVERY = ['auto', 'manual'];

// A plan is "shared" when its package name says so (e.g. "Shared", "শেয়ার্ড").
// Used for the device rule and as the default delivery of older plans.
function planAccess(plan) {
  const text = plan ? `${plan.package_type || plan.packageType || ''} ${plan.validity || ''}` : '';
  return /shared|শেয়ার্ড/i.test(text) ? 'shared' : 'personal';
}

// auto | manual for one plan. Plans saved before the setting existed have no
// value: a "Shared" plan stays manual, everything else is auto.
function planDelivery(plan) {
  const set = plan && (plan.delivery_mode || plan.deliveryMode);
  if (PLAN_DELIVERY.includes(set)) return set;
  return planAccess(plan) === 'shared' ? 'manual' : 'auto';
}

// The plan decides; an order line without a plan goes to the bot.
function lineDeliveryType(product, plan) {
  if (plan) return planDelivery(plan) === 'manual' ? 'shared' : 'personal';
  return 'personal';
}

module.exports = { PLAN_DELIVERY, planAccess, planDelivery, lineDeliveryType };
