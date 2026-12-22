/** Klien API. Semua request ke /api (diproksi Vite saat dev). */
import { http, setCsrfToken } from './http';
import type { LatLng } from './geo';

export { ApiError } from './http';
const get = http.get;
const e = encodeURIComponent;

export type HouseType = 'Putra' | 'Putri' | 'Campur';

export interface ListingSummary {
  id: string;
  name: string;
  address: string;
  description: string | null;
  type: HouseType | null;
  city: string | null;
  district: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  totalRooms: number;
  availableRooms: number;
  rating: number | null;
  reviewCount: number;
  coverPhotoUrl: string | null;
  highlights?: string[];
  /** Hanya saat posisi penyewa dikirim; null bila kos belum bertitik. */
  distanceKm?: number | null;
  /** Titik peta (null bila pemilik belum menandai lokasi). */
  location?: LatLng | null;
  /** Kos contoh (data demo/akademik): fotonya foto contoh, bukan foto kos ini. */
  isSample?: boolean;
}

export interface ListingPage {
  items: ListingSummary[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Status hunian kamar dari booking: diterima-belum-masuk = reserved; Pending tidak membuat kamar terisi. */
export type OccupancyState = 'occupied' | 'reserved' | 'maintenance' | 'available';
export interface RoomOccupancy {
  state: OccupancyState;
  start: string | null;
  end: string | null;
}
export interface OwnerRoomOccupancy extends RoomOccupancy {
  bookingId: string | null;
  bookingStatus: string | null;
  tenantName: string | null;
  pendingRequests: number;
}
export interface OccupancyCounts { total: number; available: number; reserved: number; occupied: number; maintenance: number }

export interface Room {
  id: string;
  number: string | null;
  type?: string | null;
  occupancy?: RoomOccupancy;
  floor: number | null;
  size: string | null;
  maxOccupancy: number;
  monthlyPrice: number;
  minRentMonths: number;
  notes: string | null;
  status: RoomStatus;
  isAvailable: boolean;
  bookedRanges: { start: string; end: string }[];
  facilities: { id: string; name: string | null; quantity: number }[];
}

export interface PhotoItem {
  id: number;
  roomId: string | null;
  url: string | null;
  thumbUrl: string | null;
  width: number | null;
  height: number | null;
  /** Kredit foto berlisensi (pembuat, sumber, lisensi); null = foto milik pemilik. */
  credit?: string | null;
  /** Halaman sumber foto (untuk atribusi). */
  creditUrl?: string | null;
}

export interface ListingDetail extends Omit<ListingSummary, 'coverPhotoUrl'> {
  location: LatLng | null;
  /** Deposit sekali bayar, ditagih bersama sewa bulan pertama (0 = tanpa deposit). */
  deposit: number;
  rules: string | null;
  extraInfo: string | null;
  owner: { name: string | null; memberSince: string | null; whatsappUrl: string | null };
  facilities: { id: string; name: string }[];
  rooms: Room[];
  photos: PhotoItem[];
  /** Asal data properti nyata (mis. Google Maps). */
  source?: { note: string; url: string | null } | null;
  /** Bagian data yang masih simulasi demo. */
  simulatedFields?: string[];
  reviews: { id: string; rating: number; comment: string | null; date: string; author: string; ownerReply: { text: string; date: string | null } | null }[];
}

export interface CompareItem {
  id: string;
  name: string;
  coverPhotoUrl: string | null;
  type: HouseType | null;
  city: string | null;
  district: string | null;
  address: string;
  minPrice: number | null;
  maxPrice: number | null;
  availableRooms: number;
  totalRooms: number;
  rating: number | null;
  reviewCount: number;
  houseFacilities: string[];
  roomFacilities: string[];
  location: LatLng | null;
  isSample?: boolean;
}

export interface Locations {
  cities: { name: string; count: number; districts: { name: string; count: number }[] }[];
}

export interface Facility {
  id: string;
  name: string | null;
  type: 'Room' | 'Public' | null;
}

export interface Stats {
  houses: number;
  availableRooms: number;
  cities: number;
}

// ---------------------------------------------------------------- akun

export type AccountType = 'customer' | 'owner' | 'admin';
export type AdminRole = 'super_admin' | 'moderator';

export interface Account {
  type: AccountType;
  id: string;
  email: string;
  name: string;
  phone: string | null;
  gender: string | null;
  role: AdminRole | null;
  emailVerified: boolean;
  createdAt: string;
  /** Foto profil penyewa; null = avatar bawaan (inisial). Selalu null untuk pemilik/admin. */
  avatarUrl?: string | null;
}

interface AuthResult {
  account: Account;
  csrfToken: string;
}

export interface RegisterInput {
  accountType: 'customer' | 'owner';
  name: string;
  email: string;
  phone?: string | null;
  gender?: 'Laki-laki' | 'Perempuan' | null;
  password: string;
}

export interface SessionInfo {
  id: string;
  current: boolean;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  userAgent: string | null;
  rememberMe: boolean;
}

export type BookingStatus = 'Pending' | 'AwaitingPayment' | 'Confirmed' | 'Active' | 'Completed' | 'Rejected' | 'Cancelled' | 'Expired';
export type PaymentStatus = 'Unpaid' | 'Paid' | 'Failed' | 'Expired' | 'Cancelled' | 'Refunded';

export interface Booking {
  id: string;
  status: BookingStatus;
  bookedAt: string;
  createdAt: string | null;
  startDate: string;
  endDate: string;
  months: number;
  pricePerMonth: number;
  totalPrice: number;
  requestNote: string | null;
  decisionNote: string | null;
  cancelReason: string | null;
  decidedAt: string | null;
  paymentDueAt: string | null;
  cancelledAt: string | null;
  statusChangedAt: string | null;
  listing: { id: string; name: string; address: string; district: string | null; city: string | null };
  room: { id: string; number: string | null };
  roomNumber: string | null;
  payment: { id: string; status: PaymentStatus; provider: string; method: string | null; paidAt: string | null; date: string | null; total: number; expiresAt: string | null } | null;
  paymentStatus: PaymentStatus | null;
  tenant?: { name: string; phone: string | null };
  reviewId: string | null;
  canReview: boolean;
  events?: { id: number; from: string | null; to: BookingStatus; by: string; note: string | null; at: string }[];
}

/** @deprecated nama lama; sama dengan Booking. */
export type CustomerBooking = Booking;

export type PaymentMode = 'disabled' | 'demo' | 'midtrans_sandbox';

/** Konfigurasi publik server (GET /meta/config). */
export interface PublicConfig {
  uploads: { maxFiles: number; maxMb: number };
  payment: { mode: PaymentMode };
}

export type InvoiceStatus = 'Unpaid' | 'Paid' | 'Void';
export interface Invoice {
  id: number;
  bookingId: string;
  period: number;
  periods: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  rent: number;
  deposit: number;
  amount: number;
  status: InvoiceStatus;
  overdue: boolean;
  paidAt: string | null;
  paymentId: string | null;
  simulated: boolean;
  method: string | null;
  bookingStatus: BookingStatus;
  listing: { id: string; name: string };
  room: { id: string; number: string | null };
  tenant?: { name: string };
  commissionRate?: number | null;
  commission?: number | null;
  net?: number | null;
}

export interface CustomerDashboard {
  today: string;
  rental: {
    bookingId: string;
    status: BookingStatus;
    startDate: string;
    endDate: string;
    months: number;
    pricePerMonth: number;
    listing: { id: string; name: string; address: string; district: string | null; city: string | null };
    room: { id: string; number: string | null };
  } | null;
  invoices: { paid: number; unpaid: number; overdue: number; outstanding: number };
  nextInvoice: Invoice | null;
  unreadMessages: number;
}

export interface Conversation {
  id: number;
  listing: { id: string; name: string; city: string | null };
  with: { name: string | null };
  /** resident = penyewa sedang menghuni kos ini. */
  relation?: 'resident' | 'prospect';
  lastMessage: { body: string; mine: boolean; at: string } | null;
  lastMessageAt: string | null;
  unread: number;
}
export interface ChatMessage { id: number; body: string; mine: boolean; by: 'customer' | 'owner'; at: string }
export type ChatSide = 'customer' | 'owner';

export interface Analytics {
  today: string;
  period: { from: string; to: string };
  money: { collected: number; gross: number; deposits: number; commission: number; net: number; commissionRate: number | null; commissionConfigured: boolean; uncommissionedPaid: number };
  receivables: { unpaid: { count: number; amount: number }; overdue: { count: number; amount: number } };
  rooms: { total: number; occupied: number; booked: number; maintenance: number; available: number; occupancyRate: number };
  monthly: { month: string; billed: number; settled: number; collected: number; gross: number; commission: number; net: number; bookings: number }[];
  properties: { id: string; name: string; city: string | null; status: string; archived?: boolean; ownerId: string; ownerName: string; rooms: number; occupied: number; available: number; collected: number; outstanding: number }[];
}

export interface OwnerTenant {
  bookingId: string;
  status: BookingStatus;
  startDate: string;
  endDate: string;
  months: number;
  pricePerMonth: number;
  tenant: { id: string; name: string; phone: string | null };
  listing: { id: string; name: string };
  room: { id: string; number: string | null };
  invoices: { paid: number; unpaid: number; overdue: number };
  outstanding: number;
  nextDue: string | null;
}

export interface PaymentInfo {
  id: string;
  /** true = pembayaran SIMULASI (mode demo), tanpa uang sungguhan. */
  simulated: boolean;
  status: PaymentStatus;
  total: number;
  orderId: string | null;
  method: string | null;
  redirectUrl: string | null;
  snapToken: string | null;
  expiresAt: string | null;
  paidAt: string | null;
}

export type ListingStatus = 'draft' | 'pending_review' | 'approved' | 'rejected' | 'suspended';
export type RoomStatus = 'Available' | 'Occupied' | 'Unavailable';

export interface OwnerListingSummary {
  id: string;
  name: string;
  address: string;
  city: string | null;
  district: string | null;
  type: HouseType | null;
  status: ListingStatus;
  statusLabel: string;
  moderationNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  updatedAt: string;
  rooms: number;
  availableRooms: number;
  minPrice: number | null;
  photos: number;
  pendingBookings: number;
  coverUrl: string | null;
  archivedAt?: string | null;
  occupancy?: OccupancyCounts;
  roomTypes?: (OccupancyCounts & { type: string; minPrice: number })[];
}

export interface OwnerRoom {
  id: string;
  number: string | null;
  type?: string | null;
  occupancy?: OwnerRoomOccupancy | null;
  floor: number | null;
  size: string | null;
  maxOccupancy: number;
  monthlyPrice: number;
  minRentMonths: number;
  status: RoomStatus;
  notes: string | null;
  facilityIds: string[];
  openBookings: number;
}

export interface OwnerListing {
  id: string;
  name: string;
  address: string;
  city: string | null;
  district: string | null;
  type: HouseType | null;
  description: string | null;
  rules: string | null;
  extraInfo: string | null;
  deposit: number;
  location: LatLng | null;
  facilityIds: string[];
  status: ListingStatus;
  statusLabel: string;
  moderationNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  canSubmit: boolean;
  submitBlockers: string[];
  rooms: OwnerRoom[];
  photos: (PhotoItem & { broken: boolean })[];
  archivedAt?: string | null;
  archiveReason?: string | null;
  sourceNote?: string | null;
  sourceUrl?: string | null;
  simulatedFields?: string[];
}

export interface ArchiveImpact { pending: number; awaitingPayment: number; confirmed: number; active: number }

export interface ListingInput {
  name: string;
  address: string;
  city: string;
  district: string;
  type: HouseType;
  description: string | null;
  rules: string | null;
  extraInfo: string | null;
  facilityIds: string[];
  location?: LatLng | null;
  /** Deposit sekali bayar (rupiah, 0 = tanpa deposit). */
  deposit?: number;
}

export interface RoomInput {
  number: string;
  type?: string | null;
  floor: number | null;
  size: string | null;
  maxOccupancy: number;
  monthlyPrice: number;
  minRentMonths: number;
  status: RoomStatus;
  notes: string | null;
  facilityIds: string[];
}

export interface OwnerReview {
  id: string;
  rating: number;
  comment: string | null;
  date: string;
  status: 'published' | 'hidden';
  moderationNote: string | null;
  author: string;
  listing: { id: string; name: string };
  ownerReply: { text: string; date: string | null } | null;
}

export type ReportReason = 'spam' | 'offensive' | 'false_info' | 'private_data' | 'other';

export interface ModerationListingRow {
  id: string;
  name: string;
  city: string | null;
  district: string | null;
  type: HouseType | null;
  status: ListingStatus;
  ownerName: string;
  rooms: number;
  photos: number;
  previousRejections: number;
  submittedAt: string | null;
  reviewedAt: string | null;
  moderationNote: string | null;
}

export interface ModerationListing {
  id: string;
  name: string;
  address: string;
  city: string | null;
  district: string | null;
  type: HouseType | null;
  description: string | null;
  rules: string | null;
  extraInfo: string | null;
  location: LatLng | null;
  status: ListingStatus;
  moderationNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdAt: string;
  facilities: { id: string; name: string }[];
  completeness: string[];
  owner: { id: string; name: string; email: string; phone: string | null; status: string; emailVerified: boolean };
  rooms: (OwnerRoom & { facilities: { id: string; name: string }[] })[];
  photos: PhotoItem[];
  history: { id: number; action: string; actorType: string; actorName: string | null; details: Record<string, unknown>; at: string }[];
}

export interface AuditEntry {
  id: number;
  action: string;
  actorType: string;
  actorId: string | null;
  actorName: string | null;
  targetType: string;
  targetId: string | null;
  details: Record<string, unknown>;
  at: string;
}

export interface ReviewReport {
  id: number;
  reason: ReportReason;
  details: string | null;
  reporterType: 'customer' | 'owner';
  createdAt: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
  reportCount: number;
  review: { id: string; rating: number; comment: string | null; status: 'published' | 'hidden'; ownerReply: string | null };
  listing: { id: string; name: string };
}

export interface OwnerSummary {
  properties: number;
  rooms: number;
  availableRooms: number;
  pendingBookings: number;
  paidRevenue: number;
  awaitingPayment: number;
  listingsInReview: number;
}

export interface OwnerProperty {
  id: string;
  name: string | null;
  address: string | null;
  district: string | null;
  city: string | null;
  type: HouseType | null;
  rooms: number;
  availableRooms: number;
  minPrice: number | null;
  status: ListingStatus;
}

export type OwnerBooking = Booking;

export interface AdminStats {
  customers: number;
  owners: number;
  admins: number;
  listings: number;
  bookings: number;
  suspendedAccounts: number;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: 'Active' | 'Suspended';
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  suspensionReason: string | null;
}

export type UserType = 'customer' | 'owner';

export interface AdminUserDetail {
  user: AdminUser & { type: UserType; invitationPending: boolean };
  /** Pemilik */
  listings?: { id: string; name: string; city: string | null; status: ListingStatus; rooms: number; occupied: number }[];
  money?: { collected: number; outstanding: number };
  /** Penyewa */
  bookings?: { id: string; status: BookingStatus; startDate: string; endDate: string; months: number; total: number; listingName: string; roomNumber: string | null }[];
  invoices?: { paid: number; unpaid: number; overdue: number };
}

export type AdminTransaction = Invoice & { owner: { id: string; name: string }; tenant: { id: string; name: string } };

export interface CommissionSetting { rate: number | null; configured: boolean; updatedAt: string | null; updatedBy: string | null }

export interface AdminAccount {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  status: 'Active' | 'Suspended';
  invitationPending: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

/** Menyimpan token CSRF dari respons login / me (hanya di memori). */
const keepCsrf = <T extends { csrfToken: string }>(r: T) => {
  setCsrfToken(r.csrfToken);
  return r;
};

// ---------------------------------------------------------------- pengaduan penghuni
export type ComplaintSide = 'customer' | 'owner' | 'admin';
export type ComplaintStatus = 'Open' | 'InProgress' | 'Resolved' | 'Closed';
export type ComplaintCategory = 'facility' | 'cleanliness' | 'security' | 'utility' | 'internet' | 'noise' | 'other';
export type ComplaintPriority = 'low' | 'normal' | 'high';

export interface Complaint {
  id: number;
  bookingId: string;
  listing: { id: string; name: string };
  room: { number: string | null };
  tenant: { id?: string; name: string };
  owner: { id?: string; name: string };
  category: ComplaintCategory;
  title: string;
  description: string;
  priority: ComplaintPriority;
  status: ComplaintStatus;
  followUpDate: string | null;
  followUpOverdue: boolean;
  createdAt: string;
  updatedAt: string;
  lastUpdateAt: string | null;
  updateCount: number;
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface ComplaintUpdate {
  id: number;
  author: 'customer' | 'owner' | 'admin' | 'system';
  authorName: string | null;
  mine: boolean;
  message: string | null;
  statusFrom: ComplaintStatus | null;
  statusTo: ComplaintStatus | null;
  followUpDate: string | null;
  createdAt: string;
}

export interface ComplaintSummary { open: number; inProgress: number; resolved: number; closed: number; followUpOverdue: number; total: number }
export type ComplaintFilter = ComplaintStatus | 'active' | 'followUpOverdue';
export interface ComplaintInput { bookingId: string; category: ComplaintCategory; title: string; description: string; priority: ComplaintPriority }
export interface ComplaintAction { message?: string; status?: ComplaintStatus; followUpDate?: string | null }

export const api = {
  /** near dikirim lewat header (bukan URL) agar posisi penyewa tidak tercatat di log. */
  listings: (params: Record<string, string | number | boolean | undefined>, near?: LatLng) =>
    get<ListingPage>('/listings', params, near ? { 'X-RealKost-Near': `${near.lat},${near.lng}` } : undefined),
  compare: (ids: string[]) => get<{ items: CompareItem[]; missingIds: string[] }>('/listings/compare', { ids: ids.join(',') }),
  listing: (id: string) => get<ListingDetail>(`/listings/${encodeURIComponent(id)}`),
  locations: () => get<Locations>('/meta/locations'),
  facilities: () => get<{ facilities: Facility[] }>('/meta/facilities'),
  stats: () => get<Stats>('/meta/stats'),
  config: () => get<PublicConfig>('/meta/config'),

  auth: {
    me: () => get<AuthResult>('/auth/me').then(keepCsrf),
    login: (body: { email: string; password: string; rememberMe: boolean }, area: 'public' | 'admin' = 'public') =>
      http.post<AuthResult>(area === 'admin' ? '/auth/admin/login' : '/auth/login', body).then(keepCsrf),
    logout: () => http.post<void>('/auth/logout').finally(() => setCsrfToken(null)),
    logoutAll: () => http.post<{ revokedSessions: number }>('/auth/logout-all').finally(() => setCsrfToken(null)),
    register: (body: RegisterInput) => http.post<{ message: string }>('/auth/register', body),
    verifyEmail: (token: string) => http.post<{ message: string }>('/auth/verify-email', { token }),
    resendVerification: (email: string) => http.post<{ message: string }>('/auth/verify-email/resend', { email }),
    forgotPassword: (email: string) => http.post<{ message: string }>('/auth/password/forgot', { email }),
    resetPassword: (token: string, password: string) => http.post<{ message: string }>('/auth/password/reset', { token, password }),
  },

  account: {
    updateProfile: (body: { name?: string; phone?: string | null; gender?: string | null }) =>
      http.patch<{ account: Account }>('/account/profile', body),
    changePassword: (currentPassword: string, newPassword: string) =>
      http.post<{ message: string; signedOutSessions: number }>('/account/password', { currentPassword, newPassword }),
    uploadAvatar: (file: File) => {
      const form = new FormData();
      form.append('avatar', file);
      return http.upload<{ account: Account }>('/account/avatar', form);
    },
    removeAvatar: () => http.delete<{ account: Account }>('/account/avatar'),
    sessions: () => get<{ sessions: SessionInfo[] }>('/account/sessions'),
    revokeSession: (id: string) => http.delete<void>(`/account/sessions/${encodeURIComponent(id)}`),
  },

  customer: {
    bookings: () => get<{ bookings: Booking[] }>('/customer/bookings'),
    booking: (id: string) => get<{ booking: Booking }>(`/customer/bookings/${e(id)}`),
    createBooking: (body: { roomId: string; startDate: string; months: number; note?: string | null }) =>
      http.post<{ booking: Booking }>('/customer/bookings', body),
    cancelBooking: (id: string, reason?: string) => http.post<{ booking: Booking }>(`/customer/bookings/${e(id)}/cancel`, { reason: reason ?? null }),
    payment: (id: string) => get<{ mode: PaymentMode; configured: boolean; payment: PaymentInfo | null; amountDue: number | null }>(`/customer/bookings/${e(id)}/payment`),
    /** Pembayaran SIMULASI (server dengan PAYMENT_MODE=demo saja). */
    payDemo: (id: string) => http.post<{ payment: PaymentInfo }>(`/customer/bookings/${e(id)}/payment/demo`),
    startPayment: (id: string) => http.post<{ payment: PaymentInfo }>(`/customer/bookings/${e(id)}/payment`),
    refreshPayment: (id: string) => http.post<{ configured: boolean; payment: PaymentInfo | null }>(`/customer/bookings/${e(id)}/payment/refresh`),
    review: (body: { bookingId: string; rating: number; comment: string | null }) => http.post<{ review: { id: string } }>('/customer/reviews', body),
    dashboard: () => get<CustomerDashboard>('/customer/dashboard'),
    invoices: (params: { status?: InvoiceStatus; bookingId?: string } = {}) => get<{ invoices: Invoice[] }>('/customer/invoices', params),
    payInvoice: (id: number) => http.post<{ payment: PaymentInfo }>(`/customer/invoices/${id}/pay-demo`),
    reportReview: (id: string, body: { reason: ReportReason; details: string | null }) => http.post<unknown>(`/customer/reviews/${e(id)}/report`, body),
  },

  complaints: {
    list: (side: ComplaintSide, params: { status?: ComplaintFilter; listingId?: string; page?: number } = {}) =>
      get<{ page: number; summary: ComplaintSummary; complaints: Complaint[] }>(`/${side}/complaints`, params),
    get: (side: ComplaintSide, id: number) => get<{ complaint: Complaint; updates: ComplaintUpdate[] }>(`/${side}/complaints/${id}`),
    create: (body: ComplaintInput) => http.post<{ complaint: Complaint }>('/customer/complaints', body),
    act: (side: ComplaintSide, id: number, body: ComplaintAction) =>
      http.post<{ complaint: Complaint; updates: ComplaintUpdate[] }>(`/${side}/complaints/${id}/updates`, body),
  },

  chat: {
    list: (side: ChatSide) => get<{ conversations: Conversation[] }>(`/${side}/conversations`),
    start: (listingId: string) => http.post<{ conversation: Conversation }>('/customer/conversations', { listingId }),
    messages: (side: ChatSide, id: number, after?: number) => get<{ messages: ChatMessage[] }>(`/${side}/conversations/${id}/messages`, { after }),
    send: (side: ChatSide, id: number, body: string) => http.post<{ message: ChatMessage }>(`/${side}/conversations/${id}/messages`, { body }),
    read: (side: ChatSide, id: number) => http.post<{ ok: boolean }>(`/${side}/conversations/${id}/read`),
  },

  owner: {
    summary: () => get<{ summary: OwnerSummary }>('/owner/summary'),
    analytics: (params: { from?: string; to?: string } = {}) => get<Analytics>('/owner/analytics', params),
    tenants: () => get<{ tenants: OwnerTenant[] }>('/owner/tenants'),
    invoices: (params: { status?: InvoiceStatus | 'overdue'; listingId?: string } = {}) => get<{ invoices: Invoice[] }>('/owner/invoices', params),
    properties: () => get<{ properties: OwnerProperty[] }>('/owner/properties'),
    bookings: (status?: string) => get<{ bookings: Booking[] }>('/owner/bookings', { status }),
    booking: (id: string) => get<{ booking: Booking }>(`/owner/bookings/${e(id)}`),
    acceptBooking: (id: string) => http.post<{ booking: Booking }>(`/owner/bookings/${e(id)}/accept`),
    rejectBooking: (id: string, reason: string) => http.post<{ booking: Booking }>(`/owner/bookings/${e(id)}/reject`, { reason }),

    facilityCatalog: () => get<{ facilities: Facility[] }>('/owner/listings/facilities'),
    listings: () => get<{ listings: OwnerListingSummary[] }>('/owner/listings'),
    listing: (id: string) => get<{ listing: OwnerListing }>(`/owner/listings/${e(id)}`),
    createListing: (body: ListingInput) => http.post<{ listing: OwnerListing }>('/owner/listings', body),
    updateListing: (id: string, body: Partial<ListingInput>) => http.patch<{ listing: OwnerListing }>(`/owner/listings/${e(id)}`, body),
    submitListing: (id: string) => http.post<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/submit`),
    withdrawListing: (id: string) => http.post<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/withdraw`),
    deleteListing: (id: string) => http.delete<void>(`/owner/listings/${e(id)}`),
    archiveImpact: (id: string) => get<{ impact: ArchiveImpact }>(`/owner/listings/${e(id)}/archive-impact`),
    archiveListing: (id: string, reason: string | null) =>
      http.post<{ impact: ArchiveImpact; notified: number; listing: OwnerListing }>(`/owner/listings/${e(id)}/archive`, { reason }),
    restoreListing: (id: string) => http.post<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/restore`),
    uploadPhotos: (id: string, files: File[]) => {
      const form = new FormData();
      files.forEach((f) => form.append('photos', f));
      return http.upload<{ added: number[]; listing: OwnerListing }>(`/owner/listings/${e(id)}/photos`, form);
    },
    reorderPhotos: (id: string, photoIds: number[]) => http.put<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/photos/order`, { photoIds }),
    setPhotoRoom: (id: string, photoId: number, roomId: string | null) =>
      http.patch<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/photos/${photoId}`, { roomId }),
    deletePhoto: (id: string, photoId: number) => http.delete<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/photos/${photoId}`),
    createRoom: (id: string, body: RoomInput) => http.post<{ roomId: string; listing: OwnerListing }>(`/owner/listings/${e(id)}/rooms`, body),
    updateRoom: (id: string, roomId: string, body: Partial<RoomInput>) =>
      http.patch<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/rooms/${e(roomId)}`, body),
    deleteRoom: (id: string, roomId: string) => http.delete<{ listing: OwnerListing }>(`/owner/listings/${e(id)}/rooms/${e(roomId)}`),

    reviews: () => get<{ reviews: OwnerReview[] }>('/owner/reviews'),
    replyReview: (id: string, text: string) => http.post<unknown>(`/owner/reviews/${e(id)}/reply`, { text }),
    reportReview: (id: string, body: { reason: ReportReason; details: string | null }) => http.post<unknown>(`/owner/reviews/${e(id)}/report`, body),
  },

  moderation: {
    summary: () => get<{ listings: Partial<Record<ListingStatus, number>>; openReviewReports: number }>('/admin/moderation/summary'),
    listings: (params: { status: ListingStatus; q?: string; page?: number }) =>
      get<{ status: ListingStatus; page: number; pageSize: number; total: number; listings: ModerationListingRow[] }>('/admin/moderation/listings', params),
    listing: (id: string) => get<{ listing: ModerationListing }>(`/admin/moderation/listings/${e(id)}`),
    decide: (id: string, action: 'approve' | 'reject' | 'suspend' | 'reinstate', reason?: string) =>
      http.post<{ id: string; status: ListingStatus }>(`/admin/moderation/listings/${e(id)}/${action}`, reason ? { reason } : {}),
    audit: (params: { targetType?: string; page?: number }) => get<{ page: number; total: number; entries: AuditEntry[] }>('/admin/moderation/audit', params),
    reports: (status: 'open' | 'resolved' | 'dismissed') => get<{ status: string; reports: ReviewReport[] }>('/admin/moderation/reviews/reports', { status }),
    resolveReport: (id: number, body: { action: 'hide_review' | 'dismiss'; note: string }) =>
      http.post<unknown>(`/admin/moderation/reviews/reports/${id}/resolve`, body),
    hideReview: (id: string, reason: string) => http.post<unknown>(`/admin/moderation/reviews/${e(id)}/hide`, { reason }),
    publishReview: (id: string) => http.post<unknown>(`/admin/moderation/reviews/${e(id)}/publish`),
  },

  admin: {
    stats: () => get<{ stats: AdminStats }>('/admin/stats'),
    users: (params: { type: 'customer' | 'owner'; q?: string; page?: number }) =>
      get<{ type: string; page: number; total: number; users: AdminUser[] }>('/admin/users', params),
    setUserStatus: (type: 'customer' | 'owner', id: string, body: { status: 'Active' } | { status: 'Suspended'; reason: string }) =>
      http.patch<unknown>(`/admin/users/${type}/${encodeURIComponent(id)}/status`, body),
    admins: () => get<{ admins: AdminAccount[] }>('/admin/admins'),
    createAdmin: (body: { email: string; name: string; role: AdminRole }) => http.post<AdminAccount>('/admin/admins', body),
    updateAdmin: (id: string, body: { role?: AdminRole; status?: 'Active' | 'Suspended'; reason?: string }) =>
      http.patch<unknown>(`/admin/admins/${encodeURIComponent(id)}`, body),
    analytics: (params: { from?: string; to?: string } = {}) => get<Analytics>('/admin/analytics', params),
    user: (type: UserType, id: string) => get<AdminUserDetail>(`/admin/users/${type}/${encodeURIComponent(id)}`),
    createUser: (type: UserType, body: { name: string; email: string; phone?: string | null }) =>
      http.post<{ type: UserType; id: string; name: string; email: string; invitationPending: true }>(`/admin/users/${type}`, body),
    updateUser: (type: UserType, id: string, body: { name?: string; phone?: string | null }) =>
      http.patch<unknown>(`/admin/users/${type}/${encodeURIComponent(id)}`, body),
    deleteUser: (type: UserType, id: string) => http.delete<unknown>(`/admin/users/${type}/${encodeURIComponent(id)}`),
    transactions: (params: { status?: string; from?: string; to?: string; ownerId?: string; customerId?: string; listingId?: string; page?: number }) =>
      get<{ page: number; pageSize: number; total: number; totals: { amount: number; commission: number }; transactions: AdminTransaction[] }>('/admin/transactions', params),
    commission: () => get<CommissionSetting>('/admin/settings/commission'),
    setCommission: (rate: number | null) => http.put<CommissionSetting>('/admin/settings/commission', { rate }),
  },
};
