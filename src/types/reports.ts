export interface ClinicOverviewKpi {
  totalVisits: number;
  completedVisits: number;
  cancelledVisits: number;
  walkInVisits: number;
  appointmentVisits: number;
  newPatients: number;
  existingPatientVisits: number;
  totalAmountDue: number;
  totalAmountCollected: number;
  outstandingAmount: number;
}

export interface OverviewDailyTrendItem {
  date: string;
  visits: number;
  walkIns: number;
  appointments: number;
  newPatients: number;
  existingPatientVisits: number;
  completedVisits: number;
  cancelledVisits: number;
  amountDue: number;
  amountCollected: number;
  outstanding: number;
}

export interface OverviewReportResponse {
  summary: ClinicOverviewKpi;
  trend: OverviewDailyTrendItem[];
}

export interface VisitReportItem {
  id: string;
  visitDateTime: string;
  patientId: string;
  patientName: string;
  visitType: 'Walk-in' | 'Appointment';
  doctorName: string;
  reasonForVisit: string;
  status: string;
  paymentStatus?: string;
  amountDue: number;
  auditAmount?: number | null;
  totalPaid: number;
  balance: number;
}

export interface VisitsReportResponse {
  summary: {
    totalVisits: number;
    completed: number;
    cancelled: number;
    walkIns: number;
    appointments: number;
    nilPaid?: number;
  };
  data: VisitReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface RevenueReportItem {
  paymentId: string;
  paymentDate: string;
  patientId: string;
  patientName: string;
  visitId: string;
  doctorName: string;
  paymentMethod: string;
  amount: number;
  paymentStatus: string;
  isPreviousDueSettlement?: boolean;
  appliedTo?: string;
  notes: string;
}

export interface RevenueByTreatmentItem {
  treatmentName: string;
  category: string;
  count: number;
  revenue: number;
}

export interface RevenueMonthlyTrendItem {
  month: string;
  label: string;
  amountCollected: number;
}

export interface RevenueReportResponse {
  summary: {
    totalAmountDue: number;
    grossRevenue?: number;
    totalDiscounts?: number;
    discountedVisitsCount?: number;
    totalCollected: number;
    currentVisitsCollected?: number;
    previousDuesCollected?: number;
    outstandingAmount: number;
    paidVisits: number;
    nilPaidVisits?: number;
    partialPaymentVisits: number;
    unpaidVisits: number;
  };
  methodBreakdown: {
    [key in 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card']?: {
      transactionCount: number;
      amount: number;
    };
  };
  trend: { date: string; amountCollected: number }[];
  monthlyTrend?: RevenueMonthlyTrendItem[];
  revenueByTreatment?: RevenueByTreatmentItem[];
  data: RevenueReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface PatientReportItem {
  patientId: string;
  patientName: string;
  phone: string;
  age: number;
  gender: string;
  status: string;
  patientType: 'New' | 'Returning';
  totalVisitsAllTime: number;
  lastVisitDate: string;
  registeredDate: string;
}

export interface PatientAcquisitionTrendItem {
  date: string;
  newPatients: number;
  returningPatients: number;
}

export interface PatientsReportResponse {
  summary?: {
    totalRegisteredPatients: number;
    newlyRegisteredInPeriod: number;
    activePatients: number;
    inactivePatients: number;
    visitedInPeriod: number;
    newPatients: number;
    returningPatients: number;
    retentionRate: number;
    allTimeMultiVisitRate: number;
  };
  acquisitionTrend?: PatientAcquisitionTrendItem[];
  data: PatientReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface AppointmentReportItem {
  id: string;
  source: 'DIRECT_BOOKING' | 'CLINICAL_SITTING';
  sourceLabel: string;
  appointmentDate: string;
  time: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  doctorId: string | null;
  doctorName: string;
  procedureName: string;
  sittingInfo: string | null;
  status: 'Completed' | 'Cancelled' | 'No-Show' | 'Pending';
  notes: string;
}

export interface DoctorAppointmentSummary {
  doctorId: string;
  doctorName: string;
  total: number;
  completed: number;
  pending: number;
  cancelled: number;
  noShow: number;
  completionRate: number;
}

export interface AppointmentsReportResponse {
  summary: {
    totalAppointments: number;
    completedAppointments: number;
    cancelledAppointments: number;
    noShowAppointments: number;
    pendingAppointments: number;
    completionRate: number;
  };
  doctorBreakdown: DoctorAppointmentSummary[];
  data: AppointmentReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface TreatmentCategoryProcedureCount {
  name: string;
  count: number;
  billedAmount: number;
  paidAmount: number;
  balance?: number;
}

export interface TreatmentCategoryCardSummary {
  category: string;
  patientCount: number;
  treatmentCount: number;
  billedAmount: number;
  paidAmount: number;
  balance: number;
  procedures: TreatmentCategoryProcedureCount[];
}

export interface TreatmentPatientRecordItem {
  id: string;
  date: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  category: string;
  treatmentName: string;
  toothNumbers?: string | null;
  doctorName: string;
  status: string;
  billedAmount: number;
  paidAmount: number;
  balance: number;
  paymentStatus: 'Paid' | 'Partial' | 'Unpaid' | 'No Charge';
}

export interface TreatmentReportItem {
  id: string;
  category: string;
  treatmentName: string;
  variant: string;
  plannedCount: number;
  ongoingCount?: number;
  completedCount: number;
  uniquePatients: number;
  revenue?: number;
  paidAmount?: number;
  balance?: number;
  completionRate?: number;
}

export interface TreatmentsReportResponse {
  summary: {
    totalPlanned: number;
    totalOngoing?: number;
    totalCompleted: number;
    totalTreatmentRevenue?: number;
    totalTreatmentPaid?: number;
    totalCashPaid?: number;
    totalUpiPaid?: number;
    totalOtherPaid?: number;
    totalTreatmentBalance?: number;
    totalUniquePatients?: number;
    overallCompletionRate?: number;
  };
  categoryCards?: TreatmentCategoryCardSummary[];
  chartProcedures?: TreatmentReportItem[];
  records?: TreatmentPatientRecordItem[];
  recordsPagination?: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
  data: TreatmentReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface DoctorTreatmentDistItem {
  treatmentName: string;
  count: number;
  revenue: number;
}

export interface DoctorActivityItem {
  doctorId: string;
  doctorName: string;
  role: string;
  totalAssignedVisits: number;
  patientsHandled?: number;
  newPatientsSeen: number;
  returningPatientsSeen: number;
  completedVisits: number;
  appointmentsCompleted?: number;
  cancelledVisits: number;
  revenueGenerated?: number;
  revenueCollected?: number;
  treatmentsPerformed?: number;
  avgPatientsPerDay?: number;
  treatmentDistribution?: DoctorTreatmentDistItem[];
}

export interface DoctorActivityResponse {
  data: DoctorActivityItem[];
}

export interface PaymentOutstandingItem {
  visitId: string;
  billDate: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  doctorName: string;
  reasonForVisit: string;
  billedAmount: number;
  discount: number;
  paidAmount: number;
  balance: number;
  daysPending: number;
  isOverdue: boolean;
  invoiceStatus: 'Paid' | 'Partial' | 'Unpaid' | 'Nil Paid';
}

export interface PaymentsOutstandingResponse {
  summary: {
    totalBilledAmount: number;
    totalPaidAmount: number;
    outstandingBalance: number;
    paidInvoices: number;
    partiallyPaidInvoices: number;
    partiallyPaidBalance: number;
    unpaidInvoices: number;
    unpaidBalance: number;
    overduePayments: number;
    overdueBalance: number;
    nilPaidInvoices: number;
    collectionEfficiency: number;
  };
  data: PaymentOutstandingItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface InventoryStockItem {
  id: string;
  medicineName: string;
  genericName: string;
  category: string;
  form: string;
  unit: string;
  unitPrice: number;
  currentStock: number;
  stockWarningLevel: number;
  stockValue: number;
  stockStatus: 'In Stock' | 'Low Stock' | 'Out of Stock';
}

export interface InventoryEndToEndResponse {
  summary: {
    totalItems: number;
    totalStockUnits: number;
    totalStockValue: number;
    healthyStockCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    stockReceived: number;
    stockDispensed: number;
    adjustmentCount: number;
    netAdjustmentQuantity: number;
    totalDispensedValue: number;
  };
  data: InventoryStockItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface MedicineReportItem {
  id: string;
  medicineName: string;
  genericName: string;
  category: string;
  totalPrescribedQuantity: number;
  totalDispensedQuantity: number;
  dispensingTransactions: number;
  currentStock: number;
}

export interface MedicinesReportResponse {
  summary: {
    totalDispensedUnits: number;
  };
  data: MedicineReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface InventoryMovementItem {
  id: string;
  dateTime: string;
  medicineName: string;
  movementType: 'PURCHASE_RECEIPT' | 'DISPENSING' | 'ADJUSTMENT';
  quantity: number;
  balanceAfter: number;
  referenceType: string;
  referenceId: string;
  performedBy: string;
  reason: string;
}

export interface InventoryMovementsResponse {
  summary: {
    stockReceived: number;
    stockDispensed: number;
    adjustmentCount: number;
    netAdjustmentQuantity: number;
  };
  data: InventoryMovementItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface ProcurementReportItem {
  id: string;
  orderNumber: string;
  invoiceNumber?: string | null;
  supplierName: string;
  orderDate: string;
  lineItemsCount: number;
  orderedQuantity: number;
  receivedQuantity: number;
  totalCostValue: number;
  billedAmount?: number;
  paidAmount?: number;
  balance?: number;
  paymentStatus?: string;
  status: string;
}

export interface SupplierProcurementSummary {
  supplierId: string;
  supplierName: string;
  contactPerson: string;
  phone: string;
  totalPOs: number;
  totalItemsOrdered: number;
  totalItemsReceived: number;
  totalPurchaseValue: number;
  lastOrderDate: string | null;
}

export interface ProcurementReportBillItem {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  supplierId: string;
  amount: number;
  totalPaid: number;
  balance: number;
  status: string;
  purchaseOrderId?: string | null;
}

export interface ProcurementReportPaymentItem {
  id: string;
  billId: string;
  invoiceNumber: string;
  supplierName: string;
  amount: number;
  method: string;
  date: string;
  notes?: string | null;
}

export interface ProcurementReportResponse {
  summary: {
    totalPOs: number;
    draftPOs: number;
    orderedPOs: number;
    partiallyReceivedPOs: number;
    receivedPOs: number;
    cancelledPOs: number;
    totalBillsCount?: number;
    totalBilledAmount?: number;
    totalPaidAmount?: number;
    totalOutstandingBalance?: number;
    billStatusCounts?: {
      Unpaid: number;
      Partial: number;
      Paid: number;
    };
    billStatusAmounts?: {
      Unpaid: number;
      Partial: number;
      Paid: number;
    };
    paymentMethodBreakdown?: Record<string, number>;
    totalLabOrders?: number;
    totalLabExpenses?: number;
    labOrdersGoing?: number;
    labOrdersCollected?: number;
  };
  data: ProcurementReportItem[];
  bills?: ProcurementReportBillItem[];
  payments?: ProcurementReportPaymentItem[];
  labOrders?: LabReportItem[];
  supplierSummary: SupplierProcurementSummary[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}

export interface LabReportItem {
  id: string;
  orderDate: string;
  labId: string;
  labName: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  workType: string;
  toothNumbers: string;
  shade?: string;
  cost: number;
  status: string;
  sentDate?: string | null;
  expectedDeliveryDate?: string | null;
  receivedDate?: string | null;
  instructions?: string | null;
}

export interface PartnerLabSummary {
  labId: string;
  labName: string;
  totalOrders: number;
  totalCost: number;
}

export interface LabReportResponse {
  summary: {
    totalLabOrders: number;
    totalLabExpenses: number;
    pendingOrders: number;
    receivedOrders: number;
    partnerLabsSummary: PartnerLabSummary[];
  };
  data: LabReportItem[];
  pagination: {
    currentPage: number;
    pageSize: number;
    totalRecords: number;
    totalPages: number;
  };
}
