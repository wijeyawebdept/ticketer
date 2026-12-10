// User related types
export interface User {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  role: UserRole;
  active: boolean;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  nic?: string;
}

export enum UserRole {
  USER = 'USER',
  ROLE_USER = 'ROLE_USER',
  ORGANIZER = 'ORGANIZER',
  ROLE_ORGANIZER = 'ROLE_ORGANIZER',
  ORGANIZER_EMPLOYEE = 'ORGANIZER_EMPLOYEE',
  ROLE_ORGANIZER_EMPLOYEE = 'ROLE_ORGANIZER_EMPLOYEE',
  GATE_STAFF = 'GATE_STAFF',
  ROLE_GATE_STAFF = 'ROLE_GATE_STAFF',
  ADMIN = 'ADMIN',
  ROLE_ADMIN = 'ROLE_ADMIN',
  SUPER_ADMIN = 'SUPER_ADMIN',
  ROLE_SUPER_ADMIN = 'ROLE_SUPER_ADMIN'
}

export interface UserCreateRequest {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  phoneNumber?: string;
  role: UserRole;
}

export interface UserUpdateRequest {
  firstName?: string;
  lastName?: string;
  email?: string;
  phoneNumber?: string;
  password?: string; // Optional for updates
  role?: UserRole;
}

// Event related types
export interface EventCategory {
  id: string;
  categoryName: string;
  description?: string;
  icon?: string;
  colorCode?: string;
  active: number;
  createdBy?: string;
  createdAt: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface EventCategoryRequest {
  categoryName: string;
  description?: string;
}

export interface TicketCategory {
  categoryId?: string;
  categoryName: string;
  description?: string;
  price: number;
  capacity: number;
  isSharedArea?: boolean;
  sharedAreaNumber?: number;
  /** The venue's SeatCategory name this ticket covers (e.g. "Platinum"). Used for seat price lookup. */
  venueSeatCategoryName?: string;
  // Sales timeline support (e.g. for Early Bird tickets)
  salesStartDate?: string;
  salesEndDate?: string;
  earlyBirdPrice?: number | string;
  earlyBirdCapacity?: number | string;
  // Deal fields
  dealActive?: boolean;
  dealType?: 'PERCENTAGE_DISCOUNT' | 'BUY_X_GET_Y_FREE';
  dealDiscountPercentage?: number;
  dealBuyQuantity?: number;
  dealFreeQuantity?: number;
  dealLabel?: string;
  discountedPrice?: number;
}

/** Venue seat zone summary returned by GET /api/venue-seats/layout/{venueId}/categories */
export interface VenueSeatCategory {
  categoryName: string;   // e.g. "Platinum", "Gold"
  colorCode: string;      // e.g. "#FFD700"
  seatCount: number;      // number of seats in this zone
}

export interface TicketCategoryDeal {
  categoryId: string;
  categoryName: string;
  description?: string;
  originalPrice: number;
  discountedPrice: number;
  dealType: 'PERCENTAGE_DISCOUNT' | 'BUY_X_GET_Y_FREE';
  dealDiscountPercentage?: number;
  dealBuyQuantity?: number;
  dealFreeQuantity?: number;
  dealLabel?: string;
  dealActive: boolean;
  capacity: number;
  isSharedArea: boolean;
  sharedAreaNumber?: number;
  eventId: string;
  eventName: string;
  eventImageUrl?: string;
  eventStartDateTime?: string;
  venueName?: string;
  eventMinPrice?: number;
  eventSlug?: string;
}

export interface TicketDealRequest {
  categoryId: string;
  dealActive: boolean;
  dealType?: 'PERCENTAGE_DISCOUNT' | 'BUY_X_GET_Y_FREE';
  dealDiscountPercentage?: number;
  dealBuyQuantity?: number;
  dealFreeQuantity?: number;
  dealLabel?: string;
}

export interface Event {
  id: string;
  eventId: string; // For backward compatibility
  name: string;
  description: string;
  startDateTime: string; // Next/earliest schedule date-time
  endDateTime: string;   // Next/earliest schedule end time
  nextSchedule?: EventSchedule; // Next upcoming schedule
  venue: Venue;
  category?: EventCategory; // Event category (FK relationship)
  status: EventStatus;
  active?: number; // 1=active, 0=inactive, -1=deleted
  createdBy: User;
  organizer?: User;
  createdAt: string;
  updatedAt: string | null;
  ticketCutoffTime?: string;
  scheduledPublishTime?: string;
  imageUrl?: string;
  basePrice?: number; // Auto-computed from min ticket category price; no longer set by form
  ticketsAvailable: number;
  totalCapacity: number; // Event's configured capacity
  availableSeats: number; // Current available seats for the event
  ticketPrice: number;
  ticketCategories?: TicketCategory[]; // Added ticket categories
  schedules?: EventSchedule[]; // Added schedules
  eventSchedules?: EventSchedule[];
  hasDeal?: boolean; // Indicates if event has special deals
  dealType?: string; // e.g., 'DISCOUNT', 'BUY_X_GET_Y', 'CREDIT_CARD', 'EARLY_BIRD'
  dealDescription?: string; // e.g., "Buy 11 Get 1 Off", "20% Off with Visa"
  discountPercentage?: number; // Percentage discount if applicable
  slug?: string; // URL-friendly name
}

export enum EventStatus {
  DRAFT = 'DRAFT',
  PUBLISHED = 'PUBLISHED',
  CANCELLED = 'CANCELLED',
  COMPLETED = 'COMPLETED'
}

// Event Schedule types
export enum ScheduleStatus {
  ACTIVE = 'ACTIVE',
  CANCELLED = 'CANCELLED',
  SOLD_OUT = 'SOLD_OUT',
  COMPLETED = 'COMPLETED'
}

export interface EventSchedule {
  scheduleId: string;
  eventId: string;
  eventName: string;
  scheduleDate: string; // LocalDate from backend
  startTime: string; // LocalTime from backend
  endTime: string;
  capacity: number;
  availableSeats: number;
  bookedSeats: number;
  priceAdjustment: number;
  finalPrice: number;
  status: ScheduleStatus;
  notes?: string;
  isBookable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EventScheduleRequest {
  scheduleDate: string;
  startTime: string;
  endTime: string;
  capacity: number;
  priceAdjustment?: number;
  notes?: string;
}

// Venue related types
export interface Venue {
  id: string;
  name: string;
  description: string;
  address: string;
  city: string;
  state: string;
  zipCode: string;
  capacity: number;
  status?: number; // 1=active, 0=inactive, -1=soft deleted
  seatingLayout?: { [key: string]: any };
  // Shared/Common areas (standing areas without seats)
  hasSharedAreas?: boolean;
  sharedAreaCount?: number;
  sharedAreaTotalCapacity?: number;
  createdAt?: string;
  updatedAt?: string;
}

// Booking related types
export interface Booking {
  bookingId: string;
  bookingReference: string;
  bookingTime: string; // Changed from bookingDate to match API
  bookingDate?: string; // Keep for backward compatibility
  status: BookingStatus;
  totalAmount: number;
  discountAmount?: number;
  discountInfo?: string;
  ticketCount: number;
  attended?: boolean;
  currency?: string;
  
  // User information
  userId?: string;
  userFirstName?: string;
  userLastName?: string;
  userEmail?: string;
  customerNic?: string;
  user?: User; // Keep for backward compatibility
  
  // Event information
  eventId?: string;
  eventName?: string;
  eventDescription?: string;
  eventImageUrl?: string;
  event?: Event; // Keep for backward compatibility
  
  // Schedule information
  scheduleId?: string;
  scheduleDate?: string;
  scheduleStartTime?: string;
  scheduleEndTime?: string;
  scheduleFinalPrice?: number;
  scheduleStatus?: string;
  eventSchedule?: EventSchedule;
  numberOfTickets?: number;
  
  // Venue information
  venueId?: string;
  venueName?: string;
  venueAddress?: string;
  
  // Booking seats
  seats?: BookingSeatInfo[];
  
  requestSeparateTickets?: boolean;
  qrCodeBase64?: string;
  customerPhone?: string;
  customerEmail?: string;
  finalAmount?: number;

  // PCI-safe payment card metadata from MPGS
  cardScheme?: string;
  cardBrand?: string;
  cardFundingMethod?: string;
  cardIssuer?: string;
  cardMaskedNumber?: string;
  cardLast4?: string;
  cardExpiry?: string;
  cardholderName?: string;
  
  // Legacy field for backward compatibility
  id?: string;
}

export interface BookingSeatInfo {
  bookingSeatId?: string;
  seatId?: string;
  ticketCode?: string;
  venueSeatId?: string;
  seatNumber?: string;
  seatRow?: string;
  section?: string;
  price: number;
  isSharedAreaTicket?: boolean;
  sharedAreaNumber?: number;
  checkedIn?: boolean;
  checkedInAt?: string;
  ticketQrCodeBase64?: string;
}

export enum BookingStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  CANCELLED = 'CANCELLED',
  COMPLETED = 'COMPLETED',
  REFUNDED = 'REFUNDED'
}

// Transaction related types
export interface Transaction {
  id: string;
  transactionId: string; // For backward compatibility
  transactionReference?: string;
  type?: string;
  booking?: Booking;
  bookingId?: string;
  bookingReference?: string;
  eventName?: string;
  customerName?: string;
  customerEmail?: string;
  customerNic?: string;
  amount: number;
  status: TransactionStatus | string;
  paymentMethod: string;
  createdAt: string;
  completedAt?: string | null;
  transactionDate: string; // Date of transaction
  updatedAt?: string;
  paymentReference?: string; // Reference number for payment
  errorMessage?: string;
  notes?: string; // Additional notes
  // PCI-safe payment card metadata from MPGS
  cardScheme?: string;
  cardBrand?: string;
  cardFundingMethod?: string;
  cardIssuer?: string;
  cardMaskedNumber?: string;
  cardLast4?: string;
  cardExpiry?: string;
  cardholderName?: string;
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  SUCCESS = 'SUCCESS',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED',
  REFUNDED = 'REFUNDED'
}

// Dashboard related types
export interface DashboardOverview {
  totalRevenue: number;
  totalUsers: number;
  activeEventsCount: number;
  todayBookings: number;
  weekBookings: number;
  monthBookings: number;
  // SUPER_ADMIN exclusive fields
  superAdminCount?: number;
  adminCount?: number;
  organizerCount?: number;
}

// Profile related types
export interface ProfileDTO {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  dateOfBirth?: string;
  profilePicture?: string;
  role: string;
  active: boolean;
  emailVerified: boolean;
  createdAt: string;
  lastLoginAt?: string;
  updatedAt?: string;
  loginEmailEnabled: boolean;
  emailNotificationsEnabled: boolean;
  smsNotificationsEnabled: boolean;
  marketingEmailsEnabled: boolean;
  // Organizer-specific
  organizationName?: string;
  businessRegistrationNumber?: string;
  taxId?: string;
  businessAddress?: string;
  businessPhone?: string;
  // Banking
  bankName?: string;
  bankAccountNumber?: string;
  bankRoutingNumber?: string;
}

export interface ProfileUpdateDTO {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  dateOfBirth?: string;
  profilePicture?: string;
  // Organizer-specific
  organizationName?: string;
  businessRegistrationNumber?: string;
  taxId?: string;
  businessAddress?: string;
  businessPhone?: string;
  // Banking
  bankName?: string;
  bankAccountNumber?: string;
  bankRoutingNumber?: string;
}

// Role Management types
export interface Role {
  roleId: string;
  roleName: string;
  roleDescription: string;
  isSystemRole: boolean;
  canManageUsers: boolean;
  canManageEvents: boolean;
  canManageVenues: boolean;
  canManageBookings: boolean;
  canViewReports: boolean;
  canManageRoles: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// Promo Code types
export type PromoCodeScope = 'ALL_EVENTS' | 'EVENT' | 'TICKET_CATEGORY';

export interface PromoCode {
  id: string;
  code: string;
  description?: string;
  discountPercentage: number;
  maxDiscountAmount?: number;
  scope: PromoCodeScope;
  eventId?: string;
  eventName?: string;
  ticketCategoryId?: string;
  ticketCategoryName?: string;
  organizerId?: string;
  organizerName?: string;
  createdByRole: 'ADMIN' | 'ORGANIZER';
  startDate?: string;
  endDate?: string;
  usageLimit?: number;
  usageCount: number;
  minOrderAmount?: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
  updatedBy?: string;
}

export interface PromoCodeRequest {
  code: string;
  description?: string;
  discountPercentage: number;
  maxDiscountAmount?: number;
  scope: PromoCodeScope;
  eventId?: string;
  ticketCategoryId?: string;
  ticketCategoryName?: string;
  startDate?: string;
  endDate?: string;
  usageLimit?: number;
  minOrderAmount?: number;
  isActive?: boolean;
}

export interface ValidatePromoCodeRequest {
  code: string;
  eventId: string;
  seats?: Array<{
    seatId: string;
    categoryId?: string;
    categoryName?: string;
    venueSeatCategoryName?: string;
    price: number;
  }>;
  sharedAreas?: Array<{
    categoryId?: string;
    categoryName?: string;
    sharedAreaNumber?: number;
    ticketCount: number;
    pricePerTicket: number;
  }>;
  subTotal: number;
}

export interface ValidatePromoCodeResponse {
  valid: boolean;
  code?: string;
  description?: string;
  discountPercentage?: number;
  discountAmount?: number;
  finalAmount?: number;
  message: string;
  scope?: string;
  appliedTarget?: string;
}

// Gate Staff & Assignment Types
export interface GateStaff {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber?: string;
  nic?: string;
  role: string;
  active: number; // 1 = active, 0 = inactive, -1 = deleted
  emailVerified: boolean;
  notes?: string;
  createdAt: string;
  lastLoginAt?: string | null;
  activeAssignmentsCount?: number;
}

export interface CreateGateStaffRequest {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  phoneNumber?: string;
  nic?: string;
  notes?: string;
}

export interface UpdateGateStaffRequest {
  firstName: string;
  lastName: string;
  phoneNumber?: string;
  nic?: string;
  password?: string;
  active?: number;
  notes?: string;
}

export interface GateStaffAssignment {
  assignmentId: string;
  staffUserId: string;
  staffName: string;
  staffEmail: string;
  staffPhone?: string;
  eventId: string;
  eventTitle: string;
  venueName?: string;
  scheduleId?: string;
  scheduleDate?: string;
  startTime?: string;
  endTime?: string;
  isAllSchedules: boolean;
  assignedById?: string;
  assignedByName?: string;
  isAssignedByAdmin?: boolean;
  assignedAt: string;
  gateName?: string;
  notes?: string;
  isActive: boolean;
}

export interface AssignGateStaffRequest {
  eventId: string;
  scheduleIds?: string[];
  staffUserIds: string[];
  gateName?: string;
  notes?: string;
}

export interface UpdateGateStaffAssignmentRequest {
  staffUserId?: string;
  scheduleId?: string | null;
  isAllSchedules?: boolean;
  gateName?: string;
  notes?: string;
}

