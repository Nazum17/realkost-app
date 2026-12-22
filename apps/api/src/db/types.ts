/**
 * Tipe tabel untuk Kysely: skema asli FINALKOST.sql + migrasi M01–M07.
 * Nama tabel & kolom asli TIDAK diubah.
 *
 * Catatan tipe:
 *  - numeric(12,2) diparse menjadi number (lihat database.ts). Nilai Rupiah utuh aman di Number.
 *  - date dikembalikan sebagai string 'YYYY-MM-DD' agar tidak bergeser karena zona waktu.
 *  - timestamptz dikembalikan sebagai Date.
 *  - ID varchar dibuat database (M01): opsional saat INSERT dan aplikasi TIDAK boleh mengisinya.
 */
import type { ColumnType, Generated } from 'kysely';

type DateString = ColumnType<string, string, string>;
/** ID dibuat oleh DEFAULT realkost_next_id(...). */
type GeneratedId = ColumnType<string, never, never>;
/** created_at / updated_at: diisi database. */
type Timestamp = ColumnType<Date, never, never>;
type NullableTimestamp = ColumnType<Date | null, Date | null | undefined, Date | null>;

export type AccountStatus = 'Active' | 'Suspended';

/** Kolom keamanan akun yang ditambahkan M04 pada owner, customer, dan admin. */
interface AccountSecurityColumns {
  account_status: ColumnType<AccountStatus, AccountStatus | undefined, AccountStatus>;
  suspended_at: NullableTimestamp;
  suspension_reason: string | null;
  failed_login_count: ColumnType<number, number | undefined, number>;
  locked_until: NullableTimestamp;
  last_login_at: NullableTimestamp;
  password_changed_at: NullableTimestamp;
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: NullableTimestamp;
}

export interface OwnerTable extends AccountSecurityColumns {
  owner_id: GeneratedId;
  owner_email: string;
  owner_name: string;
  owner_phone_num: string | null;
  owner_password: string;
  bank_name: string | null;
  bank_account_num: string | null;
  email_verified_at: NullableTimestamp;
}

export interface CustomerTable extends AccountSecurityColumns {
  cust_id: GeneratedId;
  cust_email: string;
  cust_name: string;
  cust_phone_num: string | null;
  cust_password: string;
  cust_gender: string | null;
  url_ktp: string | null;
  email_verified_at: NullableTimestamp;
  avatar_url: string | null;
  avatar_key: string | null;
}

export type AdminRole = 'super_admin' | 'moderator';

export interface AdminTable extends AccountSecurityColumns {
  admin_id: GeneratedId;
  admin_email: string;
  admin_name: string;
  admin_password: string;
  admin_role: AdminRole;
  created_by: string | null;
}

export type AccountType = 'customer' | 'owner' | 'admin';

export interface EmailRegistryTable {
  email_normalized: string;
  account_type: AccountType;
  account_id: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export type SessionRevokeReason = 'logout' | 'logout_all' | 'password_changed' | 'suspended' | 'rotated' | 'admin';

export interface AuthSessionTable {
  session_id: Generated<string>;
  token_hash: Buffer;
  csrf_token: string;
  account_type: AccountType;
  account_id: string;
  remember_me: ColumnType<boolean, boolean | undefined, boolean>;
  created_at: Timestamp;
  last_seen_at: ColumnType<Date, Date | undefined, Date>;
  expires_at: Date;
  revoked_at: NullableTimestamp;
  revoke_reason: SessionRevokeReason | null;
  ip_address: string | null;
  user_agent: string | null;
}

export type TokenPurpose = 'verify_email' | 'reset_password';

export interface AuthTokenTable {
  token_id: Generated<string>;
  token_hash: Buffer;
  purpose: TokenPurpose;
  account_type: AccountType;
  account_id: string;
  created_at: Timestamp;
  expires_at: Date;
  used_at: NullableTimestamp;
}

export type HouseType = 'Putra' | 'Putri' | 'Campur';
export type ListingStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'suspended';
export type RoomStatus = 'Available' | 'Occupied' | 'Unavailable';
export type BookingStatus =
  | 'Pending' | 'AwaitingPayment' | 'Confirmed' | 'Active' | 'Completed' | 'Rejected' | 'Cancelled' | 'Expired';
export type PaymentStatus = 'Unpaid' | 'Paid' | 'Failed' | 'Expired' | 'Cancelled' | 'Refunded';
export type ActorType = 'customer' | 'owner' | 'admin' | 'system';

interface SoftDeleteColumns {
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: NullableTimestamp;
}

/** Kolom yang diisi trigger database (M05–M07). Aplikasi tidak menulisnya langsung. */
type TriggerSet<T> = ColumnType<T, never, never>;

export interface BoardinghouseTable extends SoftDeleteColumns {
  b_house_id: GeneratedId;
  address: string;
  description: string | null;
  place_name: string;
  owner_id: string;
  house_type: HouseType | null;
  city: string | null;
  district: string | null;
  /** numeric(9,6): pg mengembalikan string; ditulis sebagai number (M09). */
  latitude: ColumnType<string | null, number | null | undefined, number | null>;
  longitude: ColumnType<string | null, number | null | undefined, number | null>;
  listing_status: ColumnType<ListingStatus, ListingStatus | undefined, ListingStatus>;
  rules: string | null;
  extra_info: string | null;
  submitted_at: TriggerSet<Date | null>;
  reviewed_at: TriggerSet<Date | null>;
  reviewed_by: TriggerSet<string | null>;
  moderation_note: string | null;
  /** M10: deposit ditagih sekali di tagihan bulan pertama. */
  deposit_amount: ColumnType<number, number | undefined, number>;
  /** M11: true = kos contoh/demo, bukan kos nyata. */
  is_sample: ColumnType<boolean, boolean | undefined, boolean>;
  /** 0015: diarsipkan pemilik (tidak tampil & tidak bisa dipesan; sewa berjalan tetap). */
  archived_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  archive_reason: ColumnType<string | null, string | null | undefined, string | null>;
  /** 0015: asal data properti nyata (mis. Google Maps) dan bagian data yang masih simulasi demo. */
  source_note: ColumnType<string | null, string | null | undefined, string | null>;
  source_url: ColumnType<string | null, string | null | undefined, string | null>;
  simulated_fields: ColumnType<string[], string[] | undefined, string[]>;
}

export interface RoomTable extends SoftDeleteColumns {
  room_id: GeneratedId;
  b_house_id: string;
  monthly_price: number;
  room_status: RoomStatus;
  room_floor: number | null;
  room_number: string | null;
  room_size: string | null;
  max_occupancy: ColumnType<number, number | undefined, number>;
  min_rent_months: ColumnType<number, number | undefined, number>;
  room_notes: string | null;
  /** 0015: nama tipe kamar, mis. "Kamar AC". */
  room_type: ColumnType<string | null, string | null | undefined, string | null>;
}

export interface FacilityTable {
  facility_id: GeneratedId;
  facility_name: string;
  facility_type: 'Room' | 'Public';
}

export interface RoomfacilityTable {
  room_id: string;
  facility_id: string;
  total_facility: ColumnType<number | null, number | undefined, number | null>;
}

export interface HouseFacilityTable {
  b_house_id: string;
  facility_id: string;
}

export interface RoomphotoTable extends SoftDeleteColumns {
  photo_id: Generated<number>;
  b_house_id: string;
  room_id: string | null;
  photo_url: string;
  sort_order: ColumnType<number, number | undefined, number>;
  storage_key: string | null;
  thumb_url: string | null;
  width: number | null;
  height: number | null;
  /** Kredit/atribusi foto berlisensi (0012); null = foto milik pemilik. */
  credit: ColumnType<string | null, string | null | undefined, string | null>;
  /** Tautan halaman sumber foto berlisensi (0013), https saja. */
  credit_url: ColumnType<string | null, string | null | undefined, string | null>;
}

export interface BookingTable {
  booking_id: GeneratedId;
  room_id: string;
  cust_id: string;
  /** Diisi trigger dari tanggal hari ini. */
  booking_date: ColumnType<string, string | undefined, never>;
  date_initiation: ColumnType<string, string, never>;
  rent_duration: ColumnType<number, number, never>;
  booking_status: BookingStatus;
  /** Dihitung trigger dari harga kamar × durasi. Nilai dari aplikasi diabaikan. */
  total_price: ColumnType<number, number | undefined, never>;
  end_date: ColumnType<string, string | undefined, never>;
  price_per_month: ColumnType<number, number | undefined, never>;
  request_note: ColumnType<string | null, string | null | undefined, never>;
  decided_at: TriggerSet<Date | null>;
  decision_note: string | null;
  payment_due_at: TriggerSet<Date | null>;
  cancelled_at: TriggerSet<Date | null>;
  cancel_reason: string | null;
  status_changed_at: TriggerSet<Date>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface BookingEventTable {
  event_id: Generated<string>;
  booking_id: string;
  from_status: string | null;
  to_status: string;
  actor_type: string;
  actor_id: string | null;
  note: string | null;
  created_at: Timestamp;
}

export interface PaymentTable {
  payment_id: GeneratedId;
  payment_date: DateString | null;
  /** Diambil trigger dari total booking. */
  payment_total: ColumnType<number, number | undefined, never>;
  payment_method: string | null;
  payment_status: PaymentStatus;
  booking_id: string;
  provider: 'legacy' | 'midtrans' | 'demo';
  order_id: string | null;
  provider_transaction_id: string | null;
  provider_status: string | null;
  fraud_status: string | null;
  payment_type: string | null;
  snap_token: string | null;
  redirect_url: string | null;
  expires_at: Date | null;
  paid_at: Date | null;
  /** Diisi trigger: tagihan terbuka tertua yang dilunasi pembayaran ini (M10). */
  invoice_id: ColumnType<number | null, never, never>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PaymentNotificationTable {
  notification_id: Generated<string>;
  provider: string;
  order_id: string | null;
  transaction_id: string | null;
  transaction_status: string | null;
  status_code: string | null;
  gross_amount: string | null;
  signature_valid: boolean;
  outcome: 'applied' | 'duplicate' | 'ignored' | 'rejected_signature' | 'rejected_amount' | 'unknown_order' | 'error';
  payload: ColumnType<unknown, string, never>;
  received_at: Timestamp;
}

export interface CustomerreviewTable extends SoftDeleteColumns {
  review_id: GeneratedId;
  booking_id: string;
  cust_id: string;
  /** Diisi trigger dari booking. */
  b_house_id: ColumnType<string, string | undefined, never>;
  rating: number;
  comment: string | null;
  review_date: ColumnType<Date, Date | undefined, never>;
  review_status: ColumnType<'published' | 'hidden', undefined, 'published' | 'hidden'>;
  owner_reply: ColumnType<string | null, undefined, string | null>;
  owner_replied_at: TriggerSet<Date | null>;
  moderation_note: ColumnType<string | null, undefined, string | null>;
  moderated_by: TriggerSet<string | null>;
  moderated_at: TriggerSet<Date | null>;
}

export interface ReviewReportTable {
  report_id: Generated<string>;
  review_id: string;
  reporter_type: 'customer' | 'owner';
  reporter_id: string;
  reason: 'spam' | 'offensive' | 'false_info' | 'private_data' | 'other';
  details: string | null;
  report_status: ColumnType<'open' | 'resolved' | 'dismissed', undefined, 'resolved' | 'dismissed'>;
  resolved_by: TriggerSet<string | null>;
  resolved_at: TriggerSet<Date | null>;
  resolution_note: ColumnType<string | null, undefined, string | null>;
  created_at: Timestamp;
}

export interface AuditLogTable {
  audit_id: Generated<string>;
  actor_type: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  details: ColumnType<unknown, string | undefined, never>;
  created_at: Timestamp;
}

export type InvoiceStatus = 'Unpaid' | 'Paid' | 'Void';
type Numeric = ColumnType<number, never, never>;

/** Tagihan sewa per bulan (M10). Dibuat & dilunasi oleh trigger; aplikasi hanya membaca. */
export interface RentInvoiceTable {
  invoice_id: Generated<number>;
  booking_id: string;
  period_no: number;
  period_start: DateString;
  period_end: DateString;
  due_date: DateString;
  rent_amount: ColumnType<number, number, never>;
  deposit_amount: ColumnType<number, number | undefined, never>;
  amount: Numeric;
  invoice_status: ColumnType<InvoiceStatus, InvoiceStatus | undefined, InvoiceStatus>;
  paid_at: Date | null;
  payment_id: string | null;
  commission_rate: ColumnType<number | null, never, never>;
  commission_amount: ColumnType<number | null, never, never>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface PlatformSettingTable {
  setting_key: string;
  setting_value: ColumnType<unknown, string, string>;
  updated_at: Timestamp;
  updated_by: string | null;
}

export interface ConversationTable {
  conversation_id: Generated<number>;
  b_house_id: string;
  cust_id: string;
  /** Diisi trigger dari kos. */
  owner_id: ColumnType<string, string | undefined, never>;
  last_message_at: TriggerSet<Date | null>;
  customer_last_read_at: Date | null;
  owner_last_read_at: Date | null;
  created_at: Timestamp;
}

export interface ChatMessageTable {
  message_id: Generated<number>;
  conversation_id: number;
  sender_type: 'customer' | 'owner';
  sender_id: string;
  body: string;
  created_at: Timestamp;
}

export type ComplaintStatus = 'Open' | 'InProgress' | 'Resolved' | 'Closed';
export type ComplaintCategory = 'facility' | 'cleanliness' | 'security' | 'utility' | 'internet' | 'noise' | 'other';

export interface ComplaintTable {
  complaint_id: Generated<number>;
  booking_id: string;
  /** Diisi trigger dari booking. */
  cust_id: ColumnType<string, string | undefined, never>;
  b_house_id: ColumnType<string, string | undefined, never>;
  owner_id: ColumnType<string, string | undefined, never>;
  category: ComplaintCategory;
  title: string;
  description: string;
  priority: ColumnType<'low' | 'normal' | 'high', 'low' | 'normal' | 'high' | undefined, 'low' | 'normal' | 'high'>;
  complaint_status: ColumnType<ComplaintStatus, undefined, ComplaintStatus>;
  follow_up_date: ColumnType<string | null, string | null | undefined, string | null>;
  resolved_at: ColumnType<Date | null, undefined, never>;
  closed_at: ColumnType<Date | null, undefined, never>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ComplaintUpdateTable {
  update_id: Generated<number>;
  complaint_id: number;
  /** Diisi trigger dari aktor transaksi. */
  author_type: ColumnType<'customer' | 'owner' | 'admin' | 'system', undefined, never>;
  author_id: ColumnType<string | null, undefined, never>;
  message: string | null;
  status_from: ComplaintStatus | null;
  status_to: ComplaintStatus | null;
  follow_up_date: string | null;
  created_at: Timestamp;
}

export interface Database {
  owner: OwnerTable;
  customer: CustomerTable;
  admin: AdminTable;
  email_registry: EmailRegistryTable;
  auth_session: AuthSessionTable;
  auth_token: AuthTokenTable;
  boardinghouse: BoardinghouseTable;
  room: RoomTable;
  facility: FacilityTable;
  roomfacility: RoomfacilityTable;
  roomphoto: RoomphotoTable;
  booking: BookingTable;
  payment: PaymentTable;
  customerreview: CustomerreviewTable;
  house_facility: HouseFacilityTable;
  booking_event: BookingEventTable;
  payment_notification: PaymentNotificationTable;
  review_report: ReviewReportTable;
  audit_log: AuditLogTable;
  rent_invoice: RentInvoiceTable;
  platform_setting: PlatformSettingTable;
  conversation: ConversationTable;
  chat_message: ChatMessageTable;
  complaint: ComplaintTable;
  complaint_update: ComplaintUpdateTable;
}
