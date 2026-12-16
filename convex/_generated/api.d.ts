/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as autopay from "../autopay.js";
import type * as clock from "../clock.js";
import type * as contributions from "../contributions.js";
import type * as crons from "../crons.js";
import type * as debts from "../debts.js";
import type * as demo from "../demo.js";
import type * as demoActions from "../demoActions.js";
import type * as events from "../events.js";
import type * as goals from "../goals.js";
import type * as groups from "../groups.js";
import type * as http from "../http.js";
import type * as invites from "../invites.js";
import type * as lib_accounts from "../lib/accounts.js";
import type * as lib_autopay from "../lib/autopay.js";
import type * as lib_cardPayments from "../lib/cardPayments.js";
import type * as lib_clock from "../lib/clock.js";
import type * as lib_currentUser from "../lib/currentUser.js";
import type * as lib_debts from "../lib/debts.js";
import type * as lib_events from "../lib/events.js";
import type * as lib_goalRules from "../lib/goalRules.js";
import type * as lib_goals from "../lib/goals.js";
import type * as lib_groupRules from "../lib/groupRules.js";
import type * as lib_groups from "../lib/groups.js";
import type * as lib_inviteCode from "../lib/inviteCode.js";
import type * as lib_money from "../lib/money.js";
import type * as lib_notify from "../lib/notify.js";
import type * as lib_payout from "../lib/payout.js";
import type * as lib_payoutRequests from "../lib/payoutRequests.js";
import type * as lib_roomRules from "../lib/roomRules.js";
import type * as lib_rooms from "../lib/rooms.js";
import type * as lib_rounds from "../lib/rounds.js";
import type * as lib_schedule from "../lib/schedule.js";
import type * as lib_seedAccounts from "../lib/seedAccounts.js";
import type * as lib_stripe from "../lib/stripe.js";
import type * as lib_stripeSeed from "../lib/stripeSeed.js";
import type * as lib_time from "../lib/time.js";
import type * as lib_withdrawals from "../lib/withdrawals.js";
import type * as lib_zegoToken from "../lib/zegoToken.js";
import type * as notifications from "../notifications.js";
import type * as payments from "../payments.js";
import type * as paymentsActions from "../paymentsActions.js";
import type * as payoutRequests from "../payoutRequests.js";
import type * as payouts from "../payouts.js";
import type * as rooms from "../rooms.js";
import type * as seed from "../seed.js";
import type * as transactions from "../transactions.js";
import type * as users from "../users.js";
import type * as video from "../video.js";
import type * as withdrawals from "../withdrawals.js";
import type * as withdrawalsActions from "../withdrawalsActions.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  autopay: typeof autopay;
  clock: typeof clock;
  contributions: typeof contributions;
  crons: typeof crons;
  debts: typeof debts;
  demo: typeof demo;
  demoActions: typeof demoActions;
  events: typeof events;
  goals: typeof goals;
  groups: typeof groups;
  http: typeof http;
  invites: typeof invites;
  "lib/accounts": typeof lib_accounts;
  "lib/autopay": typeof lib_autopay;
  "lib/cardPayments": typeof lib_cardPayments;
  "lib/clock": typeof lib_clock;
  "lib/currentUser": typeof lib_currentUser;
  "lib/debts": typeof lib_debts;
  "lib/events": typeof lib_events;
  "lib/goalRules": typeof lib_goalRules;
  "lib/goals": typeof lib_goals;
  "lib/groupRules": typeof lib_groupRules;
  "lib/groups": typeof lib_groups;
  "lib/inviteCode": typeof lib_inviteCode;
  "lib/money": typeof lib_money;
  "lib/notify": typeof lib_notify;
  "lib/payout": typeof lib_payout;
  "lib/payoutRequests": typeof lib_payoutRequests;
  "lib/roomRules": typeof lib_roomRules;
  "lib/rooms": typeof lib_rooms;
  "lib/rounds": typeof lib_rounds;
  "lib/schedule": typeof lib_schedule;
  "lib/seedAccounts": typeof lib_seedAccounts;
  "lib/stripe": typeof lib_stripe;
  "lib/stripeSeed": typeof lib_stripeSeed;
  "lib/time": typeof lib_time;
  "lib/withdrawals": typeof lib_withdrawals;
  "lib/zegoToken": typeof lib_zegoToken;
  notifications: typeof notifications;
  payments: typeof payments;
  paymentsActions: typeof paymentsActions;
  payoutRequests: typeof payoutRequests;
  payouts: typeof payouts;
  rooms: typeof rooms;
  seed: typeof seed;
  transactions: typeof transactions;
  users: typeof users;
  video: typeof video;
  withdrawals: typeof withdrawals;
  withdrawalsActions: typeof withdrawalsActions;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  presence: import("@convex-dev/presence/_generated/component.js").ComponentApi<"presence">;
};
