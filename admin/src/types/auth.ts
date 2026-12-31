/** admin = Brian / IT (everything) · staff = a team member with a job and abilities · owner = vehicle owner */
export type UserRole = 'admin' | 'staff' | 'owner';
export type StaffJob = 'operations' | 'finance' | 'fleet' | 'customer';

/** What a team member may do — the database checks the same names (security/16_staff_roles.sql) */
export type StaffAbility =
  | 'canBook' | 'canChangeStatus' | 'canViewHandovers' | 'canTakePayments' | 'canViewFinance'
  | 'canViewExpenses' | 'canAddExpenses' | 'canEditVehicle' | 'canViewCustomers' | 'canViewInquiries'
  | 'canViewDrivers' | 'canManageBreakdowns' | 'canViewOwners' | 'canViewFeedback' | 'canViewReferrals' | 'canViewIncomplete'
  | 'canEditPrices' | 'canAddVehicle'
  // return a car under a breakdown hold to service (security/27_ready_by_team.sql)
  | 'canMarkVehicleReady'
  // booking e-Agreement (security/23_eagreement_functions.sql)
  | 'canSendAgreements' | 'canRequestAdvance' | 'canVerifyPayments'
  // change the agreements themselves: printed design, e-Agreement wording drafts (security/34_agreement_editors.sql)
  | 'canEditAgreements'
  // Settings → Invoice design: the printed invoice (security/35_invoice_design.sql)
  | 'canDesignInvoice'
  // Settings → SMS templates: see / change the wording of the texts (security/36_sms_templates.sql)
  | 'canSmsTemplates'
  // Partner applications: vehicle owners who applied on the website (security/42_partner_first_call.sql)
  | 'canHandlePartners'
  // write a text by hand to a booking's people or any number (checked by the send-sms function too)
  | 'canSendCustomSms';

/** One part of an ability that can be switched off on its own (Permissions → Team → open the ability).
 *  Not set = follows the ability. Checked in the app; the database checks the ability itself. */
export type StaffPart =
  | 'canBookCreate' | 'canBookEdit' | 'canBookCancel'
  | 'canPayRecord' | 'canPayRefund' | 'canPayDeposit' | 'canPayCharges'
  | 'canHandoverPickup' | 'canHandoverReturn'
  | 'canFinanceCommissions' | 'canFinancePayouts' | 'canFinanceAccounts' | 'canFinanceCredit'
  // these two are checked by the database too (34)
  | 'canAgreementDesign' | 'canAgreementWording'
  // the Word agreements (owners, drivers, renters) — checked by the database too (43)
  | 'canAgreementDocs'
  // changing the SMS wording is checked by the database too (36)
  | 'canSmsTemplatesView' | 'canSmsTemplatesEdit'
  // the first call and the consultation are checked by the database too (42)
  | 'canPartnerFirstCall' | 'canPartnerConsult'
  // Customers: the page itself, and downloading every customer's phone number (checked in the app)
  | 'canCustomersView' | 'canCustomersExport';
export type StaffPerms = Partial<Record<StaffAbility | StaffPart, boolean>>;

export interface AppUser {
  id: string;
  username: string;
  /** Only in offline demo mode — real logins live in Supabase Auth (hashed, never readable) */
  password?: string;
  name: string;
  role: UserRole;
  ownerId?: string; // only when role === 'owner'
  /** only when role === 'staff' */
  job?: StaffJob;
  nic?: string;
  email?: string;
  /** Owner permissions as saved on the login (server-side app_metadata) */
  permissions?: Partial<OwnerPermissions> & StaffPerms;
  /** Login switched off by the admin */
  disabled?: boolean;
  lastSignIn?: string;
  /** Signed in with a temporary password — must choose their own before using the app */
  mustChangePassword?: boolean;
}

export interface OwnerPermissions {
  // ── Actions ────────────────────────────────────────────────────────────────
  canBook: boolean;           // create new bookings
  canEditVehicle: boolean;    // edit their own vehicle details
  canChangeStatus: boolean;   // change booking / vehicle status
  canAddExpenses: boolean;    // log vehicle expenses
  // ── Page visibility ────────────────────────────────────────────────────────
  canViewExpenses: boolean;   // Expenses page
  canViewHandovers: boolean;  // Handovers page
  canViewDrivers: boolean;    // Drivers page
  canViewCustomers: boolean;  // Customers page
  canViewReferrals: boolean;  // Referrals page
  canViewInquiries: boolean;  // Inquiries page
  canViewIncomplete: boolean; // Incomplete processes page
  // ── Account ────────────────────────────────────────────────────────────────
  disabled: boolean;          // admin can fully lock an owner out
}

export interface AuthState {
  /** Staff logins (loaded for the admin from the server) */
  users: AppUser[];
  currentUser: AppUser | null;
  /** The saved session has been checked (so the login page doesn't flash on reload) */
  ready: boolean;
  /** Offline demo mode only — real permissions are saved on each login */
  permissions: Record<string, OwnerPermissions>; // keyed by ownerId
  /** null when signed in, otherwise the reason */
  login: (username: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
  /** Restore the saved session and follow sign-in / sign-out */
  initAuth: () => Promise<void>;
  /** Reload the staff list (admin) */
  refreshUsers: () => Promise<void>;
  /** null when created, otherwise the reason */
  addUser: (user: Omit<AppUser, 'id'>) => Promise<string | null>;
  updatePermissions: (ownerId: string, perms: Partial<OwnerPermissions>) => Promise<void>;
  getOwnerPermissions: (ownerId: string) => OwnerPermissions;
  /** Creates a login with a generated username + temporary password, shown to the admin once */
  createOwnerAccount: (ownerId: string, ownerName: string) => Promise<{ username: string; password: string } | null>;
  /** Sets a new temporary password for a login and returns it (shown to the admin once) */
  resetPassword: (userId: string) => Promise<string | null>;
  /** Change your own password — null when done, otherwise the reason */
  changePassword: (currentPassword: string, newPassword: string) => Promise<string | null>;
  isAdmin: () => boolean;
  isOwner: () => boolean;
  /** a team member (Operations / Finance / Fleet) */
  isStaff: () => boolean;
  /** admin or team: works with the whole company's data (owners only see their own) */
  seesAll: () => boolean;
  can: (perm: keyof Omit<OwnerPermissions, 'disabled'> | StaffAbility | StaffPart) => boolean;
  /** Team logins (admin): create — returns the username and a temporary password shown once */
  createTeamLogin: (p: { username: string; name: string; job: StaffJob; permissions: StaffPerms }) => Promise<{ username: string; password: string } | string>;
  /** Team logins (admin): change job / abilities / name / disabled */
  updateTeamLogin: (id: string, p: { name?: string; job?: StaffJob; permissions?: StaffPerms; disabled?: boolean }) => Promise<string | null>;
}
