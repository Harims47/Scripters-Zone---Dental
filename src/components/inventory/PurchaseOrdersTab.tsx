import { useState, useEffect, useCallback, useMemo } from 'react';
import { api } from '../../lib/api';
import { formatDateDMY } from '../../lib/dateFormat';
import { toast } from 'react-hot-toast';
import { Plus, Trash2, Eye, Edit2, Send, XCircle, ShoppingCart, Upload, Image as ImageIcon, FileText, X, Receipt, HandCoins } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Badge } from '../ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Sheet, SheetContent, SheetScrollArea } from '../ui/sheet';
import { DrawerSection, DrawerFooterActions, ReadOnlyField } from '../ui/drawer-patterns';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from '../ui/dialog';
import { DataTable } from '../data-table/data-table';
import { DataTableToolbar } from '../data-table/data-table-toolbar';
import { DataTableEmpty } from '../data-table/data-table';
import { ReceiveGoodsDialog } from './ReceiveGoodsDialog';
import { RecordSupplierPaymentDialog } from './RecordSupplierPaymentDialog';
import { SupplierBillPaymentsModal } from './SupplierBillPaymentsModal';
import type { ColumnDef } from '@tanstack/react-table';
import type { PurchaseOrder, Supplier, PurchaseOrderStatus, SupplierBill } from '../../types/domain';
import type { Medicine } from '../../lib/mock-data/medicines';
import { isMaterialCategory } from '../../constants/supplierCatalog';

interface CreatePOItemRow {
  medicineId: string;
  orderedQuantity: number;
  unitCost: number;
}

interface PurchaseOrdersTabProps {
  initialMedicineId?: string;
  onGoodsReceived?: () => void;
}

const MATERIAL_FORMS = ['Material', 'Dental Material', 'Consumable', 'Instrument / Tool', 'Disposable', 'Equipment', 'Other Material'];

export const isMaterialItem = (item: { form?: string; category?: { name?: string } } | null | undefined): boolean => {
  if (!item) return false;
  const catName = item.category?.name || '';
  if (isMaterialCategory(catName)) return true;
  const f = (item.form || '').toLowerCase().trim();
  if (MATERIAL_FORMS.some(mf => mf.toLowerCase() === f) ||
    f.includes('material') || f.includes('equipment') || f.includes('consumable') ||
    f.includes('instrument') || f.includes('disposable') || f.includes('tool') ||
    f.includes('point') || f.includes('file') || f.includes('composite')) {
    return true;
  }
  return false;
};

export const getPurchaseOrderType = (po: PurchaseOrder): 'MATERIAL' | 'MEDICINE' => {
  if (po.notes?.includes('[Material PO]')) return 'MATERIAL';
  if (po.notes?.includes('[Item PO]') || po.notes?.includes('[Medicine PO]')) return 'MEDICINE';
  if (po.items && po.items.length > 0) {
    const hasMaterial = po.items.some(i => isMaterialItem(i.medicine));
    if (hasMaterial) return 'MATERIAL';
  }
  return 'MEDICINE';
};

export const cleanPONotes = (notes?: string | null): string => {
  if (!notes) return '';
  return notes
    .replace(/\[(Material|Item|Medicine) PO\]\s*/g, '')
    .replace(/\[Cat:[^\]]+\]\s*/g, '')
    .replace(/\[Form:[^\]]+\]\s*/g, '')
    .trim();
};

export const extractPOFilters = (po: PurchaseOrder, medicinesList: Medicine[] = []) => {
  const rawNotes = po.notes || '';
  const catMatch = rawNotes.match(/\[Cat:([^\]]+)\]/);
  const formMatch = rawNotes.match(/\[Form:([^\]]+)\]/);

  const firstMed = po.items?.[0]?.medicine || medicinesList.find(m => m.id === po.items?.[0]?.medicineId);
  const categoryId = catMatch ? catMatch[1] : ((firstMed as any)?.categoryId || firstMed?.category?.id || 'all');
  const form = formMatch ? formMatch[1] : (firstMed?.form || 'all');

  return { categoryId, form };
};

export function PurchaseOrdersTab({ initialMedicineId, onGoodsReceived }: PurchaseOrdersTabProps = {}) {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [medicines, setMedicines] = useState<Medicine[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Drawers & Dialogs
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<'create' | 'view' | 'edit'>('create');
  const [selectedOrder, setSelectedOrder] = useState<PurchaseOrder | null>(null);

  // Receive modal
  const [receiveTargetOrder, setReceiveTargetOrder] = useState<PurchaseOrder | null>(null);

  // Unified Supplier Bill & Payment Modal
  const [billPaymentPO, setBillPaymentPO] = useState<PurchaseOrder | null>(null);
  const [newBillInvoiceNumber, setNewBillInvoiceNumber] = useState('');
  const [newBillDate, setNewBillDate] = useState(new Date().toISOString().split('T')[0]);
  const [newBillAmount, setNewBillAmount] = useState<number | ''>('');
  const [newBillNotes, setNewBillNotes] = useState('');
  const [newBillImageUrl, setNewBillImageUrl] = useState<string | null>(null);
  const [newBillImageName, setNewBillImageName] = useState<string>('');
  const [previewBillImage, setPreviewBillImage] = useState<string | null>(null);
  const [isSavingBillPayment, setIsSavingBillPayment] = useState(false);

  // Payment section inside unified modal
  const [recordPaymentNow, setRecordPaymentNow] = useState(true);
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [payMethod, setPayMethod] = useState<'Cash' | 'UPI'>('UPI');
  const [payDate, setPayDate] = useState(new Date().toISOString().split('T')[0]);
  const [payNotes, setPayNotes] = useState('');

  // Selected existing bill to pay if PO already has bills
  const [selectedBillToPay, setSelectedBillToPay] = useState<string>('new');

  // Supplier Bill / Payment Modals (Phase C)
  const [paymentTargetBill, setPaymentTargetBill] = useState<SupplierBill | null>(null);
  const [viewPaymentsBill, setViewPaymentsBill] = useState<SupplierBill | null>(null);

  // Action confirmation modals
  const [confirmStatusAction, setConfirmStatusAction] = useState<{
    po: PurchaseOrder;
    targetStatus: 'Ordered' | 'Cancelled';
  } | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Create / Edit PO form state
  const [poType, setPoType] = useState<'MEDICINE' | 'MATERIAL'>('MEDICINE');
  const [poCategoryFilter, setPoCategoryFilter] = useState<'all' | 'item' | 'material'>('all');
  const [poSupplierFilter, setPoSupplierFilter] = useState('all');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poOrderDate, setPoOrderDate] = useState(new Date().toISOString().split('T')[0]);
  const [poNotes, setPoNotes] = useState('');
  const [poItems, setPoItems] = useState<CreatePOItemRow[]>([]);
  const [directInvoiceNumber, setDirectInvoiceNumber] = useState('');
  const [directBillAmountOverride, setDirectBillAmountOverride] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Item filters within Create / Edit PO drawer
  const [itemCategoryFilter, setItemCategoryFilter] = useState<string>('all');
  const [itemDosageFilter, setItemDosageFilter] = useState<string>('all');

  const filteredOrders = useMemo(() => {
    return orders.filter(po => {
      if (poCategoryFilter === 'item') {
        const type = getPurchaseOrderType(po);
        if (type !== 'MEDICINE') return false;
      } else if (poCategoryFilter === 'material') {
        const type = getPurchaseOrderType(po);
        if (type !== 'MATERIAL') return false;
      }
      if (poSupplierFilter !== 'all' && po.supplierId !== poSupplierFilter) {
        return false;
      }
      return true;
    });
  }, [orders, poCategoryFilter, poSupplierFilter]);

  const availableCategoriesForPO = useMemo(() => {
    const isMaterial = poType === 'MATERIAL';
    const activeMeds = medicines.filter(m => m.status !== 'Inactive' && (isMaterial ? isMaterialItem(m) : !isMaterialItem(m)));
    const catMap = new Map<string, string>(); // id -> name
    activeMeds.forEach(m => {
      if (m.category?.id && m.category?.name) {
        catMap.set(m.category.id, m.category.name);
      }
    });
    return Array.from(catMap.entries()).map(([id, name]) => ({ id, name }));
  }, [medicines, poType]);

  const availableDosageFormsForPO = useMemo(() => {
    const isMaterial = poType === 'MATERIAL';
    let pool = medicines.filter(m => m.status !== 'Inactive' && (isMaterial ? isMaterialItem(m) : !isMaterialItem(m)));

    if (itemCategoryFilter !== 'all') {
      pool = pool.filter(m => m.categoryId === itemCategoryFilter || (m.category?.name || '').toLowerCase() === itemCategoryFilter.toLowerCase());
    }

    const forms = Array.from(new Set(pool.map(m => m.form).filter(Boolean))) as string[];
    return forms.sort();
  }, [medicines, poType, itemCategoryFilter]);

  const filteredMedicinesForPO = useMemo(() => {
    const isMaterial = poType === 'MATERIAL';
    const seenNames = new Set<string>();
    return medicines.filter(m => {
      if (m.status === 'Inactive') return false;
      const isMat = isMaterialItem(m);
      if (isMaterial && !isMat) return false;
      if (!isMaterial && isMat) return false;

      // Category filter
      if (itemCategoryFilter !== 'all') {
        const matchesCat = m.categoryId === itemCategoryFilter ||
          (m.category?.name || '').toLowerCase() === itemCategoryFilter.toLowerCase();
        if (!matchesCat) return false;
      }

      // Dosage / Form filter
      if (itemDosageFilter !== 'all') {
        if ((m.form || '').toLowerCase() !== itemDosageFilter.toLowerCase()) return false;
      }

      // Safeguard against duplicate names
      const norm = (m.name || '').toLowerCase().trim();
      if (seenNames.has(norm)) return false;
      seenNames.add(norm);

      return true;
    });
  }, [medicines, poType, itemCategoryFilter, itemDosageFilter]);

  const fetchOrders = useCallback(async () => {
    setIsLoading(true);
    try {
      const query = new URLSearchParams();
      if (statusFilter && statusFilter !== 'all') query.set('status', statusFilter);
      if (search) query.set('search', search);

      const res = await api.get<PurchaseOrder[]>(`/api/purchase-orders?${query.toString()}`);
      setOrders(Array.isArray(res) ? res : (res as any).data || []);
    } catch (err: any) {
      console.error('Failed to load POs:', err);
      toast.error(err.response?.data?.error || 'Failed to load purchase orders');
    } finally {
      setIsLoading(false);
    }
  }, [search, statusFilter]);

  const loadDependencies = async () => {
    try {
      const [supRes, medRes] = await Promise.all([
        api.get<Supplier[]>('/api/suppliers?status=Active'),
        api.get<any>('/api/inventory?limit=500')
      ]);
      setSuppliers(Array.isArray(supRes) ? supRes : (supRes as any).data || []);
      const meds = (medRes as any).data || (Array.isArray(medRes) ? medRes : []);
      setMedicines(meds);
    } catch (err) {
      console.error('Failed to load active suppliers / medicines', err);
    }
  };

  useEffect(() => {
    fetchOrders();
    loadDependencies();
  }, [fetchOrders]);

  // Preselect medicine and open PO creation drawer if initialMedicineId is provided
  useEffect(() => {
    if (initialMedicineId) {
      loadDependencies();
      setSelectedOrder(null);
      setPoSupplierId('');
      setItemCategoryFilter('all');
      setItemDosageFilter('all');
      setPoOrderDate(new Date().toISOString().split('T')[0]);
      setPoNotes('Urgent low stock reorder');
      const med = medicines.find(m => m.id === initialMedicineId);
      const targetType = med && isMaterialItem(med) ? 'MATERIAL' : 'MEDICINE';
      setPoType(targetType);
      setPoItems([{ medicineId: initialMedicineId, orderedQuantity: 1, unitCost: 0 }]);
      setDirectInvoiceNumber('');
      setDirectBillAmountOverride('');
      setDrawerMode('create');
      setDrawerOpen(true);
    }
  }, [initialMedicineId, medicines]);

  const openCreateDrawer = (type?: 'MEDICINE' | 'MATERIAL') => {
    loadDependencies();
    setSelectedOrder(null);
    const targetType = type || (poCategoryFilter === 'material' ? 'MATERIAL' : 'MEDICINE');
    setPoType(targetType);
    setPoSupplierId('');
    setItemCategoryFilter('all');
    setItemDosageFilter('all');
    setPoOrderDate(new Date().toISOString().split('T')[0]);
    setPoNotes('');
    setPoItems([{ medicineId: '', orderedQuantity: 1, unitCost: 0 }]);
    setDirectInvoiceNumber('');
    setDirectBillAmountOverride('');
    setDrawerMode('create');
    setDrawerOpen(true);
  };

  const openViewDrawer = (po: PurchaseOrder) => {
    setSelectedOrder(po);
    setPoType(getPurchaseOrderType(po));
    setDrawerMode('view');
    setDrawerOpen(true);
  };

  const openEditDrawer = (po: PurchaseOrder) => {
    loadDependencies();
    setSelectedOrder(po);
    const type = getPurchaseOrderType(po);
    setPoType(type);
    setPoSupplierId(po.supplierId);

    const { categoryId, form } = extractPOFilters(po, medicines);
    setItemCategoryFilter(categoryId);
    setItemDosageFilter(form);

    setPoOrderDate(new Date(po.orderDate).toISOString().split('T')[0]);
    setPoNotes(cleanPONotes(po.notes));
    setPoItems(
      po.items.map((i) => ({
        medicineId: i.medicineId,
        orderedQuantity: i.orderedQuantity,
        unitCost: i.unitCost || 0
      }))
    );
    setDrawerMode('edit');
    setDrawerOpen(true);
  };

  const openBillPaymentModal = (po: PurchaseOrder) => {
    setBillPaymentPO(po);
    // Calculate total cost of received goods
    const receivedCost = po.items.reduce((s, i) => s + (i.receivedQuantity * (i.unitCost || 0)), 0);

    // Check existing unpaid bill
    const unpaidBill = po.bills?.find((b) => b.status !== 'Paid' && b.status !== 'Cancelled');
    if (unpaidBill) {
      setSelectedBillToPay(unpaidBill.id);
      const totalPaid = unpaidBill.payments
        ? unpaidBill.payments.reduce((s, p) => s + p.amount, 0)
        : (unpaidBill.totalPaid || 0);
      const balance = Math.max(0, Math.round((unpaidBill.amount - totalPaid) * 100) / 100);
      setPayAmount(balance > 0 ? balance : '');
    } else {
      setSelectedBillToPay('new');
      setPayAmount(receivedCost > 0 ? receivedCost : '');
    }

    setNewBillInvoiceNumber('');
    setNewBillDate(new Date().toISOString().split('T')[0]);
    setNewBillAmount(receivedCost > 0 ? receivedCost : '');
    setNewBillNotes('');
    setNewBillImageUrl(null);
    setNewBillImageName('');
    setRecordPaymentNow(true);
    setPayMethod('UPI');
    setPayDate(new Date().toISOString().split('T')[0]);
    setPayNotes('');
  };

  const handlePOTypeChange = (newType: 'MEDICINE' | 'MATERIAL') => {
    if (newType === poType) return;
    setPoType(newType);
    setItemCategoryFilter('all');
    setItemDosageFilter('all');
    const hasIncompatible = poItems.some(item => {
      if (!item.medicineId) return false;
      const med = medicines.find(m => m.id === item.medicineId);
      return med && (newType === 'MATERIAL' ? !isMaterialItem(med) : isMaterialItem(med));
    });
    if (hasIncompatible) {
      setPoItems([{ medicineId: '', orderedQuantity: 1, unitCost: 0 }]);
      toast(`Switched to ${newType === 'MATERIAL' ? 'Dental Material' : 'Item / Medicine'}`, {
        icon: newType === 'MATERIAL' ? '📦' : '💊'
      });
    }
  };

  const handleAddItemRow = () => {
    setPoItems((prev) => [...prev, { medicineId: '', orderedQuantity: 1, unitCost: 0 }]);
  };

  const handleAddAllActiveItems = () => {
    const isMaterial = poType === 'MATERIAL';
    const isFiltered = itemCategoryFilter !== 'all' || itemDosageFilter !== 'all';
    const activeItems = isFiltered
      ? filteredMedicinesForPO
      : medicines.filter(m => m.status !== 'Inactive' && (isMaterial ? isMaterialItem(m) : !isMaterialItem(m)));
    if (activeItems.length === 0) {
      toast.error(`No matching ${isMaterial ? 'materials' : 'medicines'} found`);
      return;
    }
    const newItems: CreatePOItemRow[] = activeItems.map((m) => ({
      medicineId: m.id,
      orderedQuantity: 1,
      unitCost: m.unitPrice || 0
    }));
    setPoItems(newItems);
    toast.success(`Loaded ${newItems.length} ${isFiltered ? 'matching' : 'active'} ${isMaterial ? 'materials' : 'medicines'} into PO`);
  };

  const handleRemoveItemRow = (idx: number) => {
    setPoItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleItemChange = (idx: number, field: keyof CreatePOItemRow, val: any) => {
    setPoItems((prev) => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], [field]: val };
      return copy;
    });
  };

  const poItemsSubtotal = useMemo(() => {
    const sum = poItems.reduce((acc, i) => acc + (Number(i.orderedQuantity) || 0) * (Number(i.unitCost) || 0), 0);
    return Math.round(sum * 100) / 100;
  }, [poItems]);

  const effectiveDirectBillAmount = useMemo(() => {
    if (directBillAmountOverride.trim() !== '') {
      const parsed = parseFloat(directBillAmountOverride);
      return isNaN(parsed) ? 0 : Math.round(parsed * 100) / 100;
    }
    return poItemsSubtotal;
  }, [directBillAmountOverride, poItemsSubtotal]);

  const handleSavePO = async () => {
    if (!poSupplierId) {
      toast.error('Please select an active supplier');
      return;
    }
    const isMaterial = poType === 'MATERIAL';
    if (poItems.length === 0) {
      toast.error(`Please add at least one ${isMaterial ? 'material' : 'medicine'} item`);
      return;
    }

    for (const item of poItems) {
      if (!item.medicineId) {
        toast.error(`Please select a ${isMaterial ? 'material' : 'medicine'} for all item rows`);
        return;
      }
      if (!item.orderedQuantity || item.orderedQuantity <= 0) {
        toast.error('Quantity must be greater than 0');
        return;
      }
    }

    setIsSaving(true);
    try {
      const typeTag = isMaterial ? '[Material PO]' : '[Item PO]';
      const catTag = itemCategoryFilter && itemCategoryFilter !== 'all' ? `[Cat:${itemCategoryFilter}]` : '';
      const formTag = itemDosageFilter && itemDosageFilter !== 'all' ? `[Form:${itemDosageFilter}]` : '';
      const clean = cleanPONotes(poNotes);
      const tags = [typeTag, catTag, formTag].filter(Boolean).join(' ');
      const finalNotes = clean ? `${tags} ${clean}` : tags;

      if (drawerMode === 'create') {
        const shouldCreateBill = effectiveDirectBillAmount > 0 || directInvoiceNumber.trim().length > 0;
        if (shouldCreateBill && effectiveDirectBillAmount <= 0) {
          toast.error('Bill total amount must be greater than 0');
          setIsSaving(false);
          return;
        }
        const invoiceNo = directInvoiceNumber.trim() || `BILL-${poOrderDate.replace(/-/g, '')}`;
        const payload: any = {
          supplierId: poSupplierId,
          orderDate: poOrderDate,
          notes: finalNotes,
          receiveImmediately: true,
          items: poItems
        };
        if (shouldCreateBill && effectiveDirectBillAmount > 0) {
          payload.bill = {
            invoiceNumber: invoiceNo,
            invoiceDate: poOrderDate,
            amount: effectiveDirectBillAmount
          };
        }

        await api.post('/api/purchase-orders', payload);
        toast.success('Bill saved & goods received into inventory stock');
        loadDependencies();
        onGoodsReceived?.();
      } else if (drawerMode === 'edit' && selectedOrder) {
        await api.put(`/api/purchase-orders/${selectedOrder.id}`, {
          supplierId: poSupplierId,
          orderDate: poOrderDate,
          notes: finalNotes,
          items: poItems
        });
        toast.success('Purchase Order updated successfully');
      }

      setDrawerOpen(false);
      fetchOrders();
    } catch (err: any) {
      toast.error(err.message || err.response?.data?.error || 'Failed to save purchase bill');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmStatusTransition = async () => {
    if (!confirmStatusAction) return;
    setIsUpdatingStatus(true);
    const { po, targetStatus } = confirmStatusAction;

    try {
      await api.patch(`/api/purchase-orders/${po.id}/status`, { status: targetStatus });
      toast.success(
        targetStatus === 'Ordered'
          ? `PO ${po.orderNumber} placed successfully`
          : `PO ${po.orderNumber} has been cancelled`
      );
      setConfirmStatusAction(null);
      fetchOrders();
    } catch (err: any) {
      toast.error(err.response?.data?.error || `Failed to transition PO to ${targetStatus}`);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const getStatusBadge = (status: PurchaseOrderStatus) => {
    switch (status) {
      case 'Draft':
        return <Badge variant="outline" className="bg-slate-100 text-slate-700 hover:bg-slate-100">Draft</Badge>;
      case 'Ordered':
        return <Badge className="bg-sky-100 text-sky-800 hover:bg-sky-100 border-sky-200">Waiting for Receive</Badge>;
      case 'Partially Received':
        return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 border-amber-200">Partially Collected</Badge>;
      case 'Received':
        return <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-emerald-200">Collected</Badge>;
      case 'Cancelled':
        return <Badge className="bg-slate-100 text-slate-500 hover:bg-slate-100">Cancelled</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  // Helper to compute active bills & paid totals for a PO
  const getPOPaymentSummary = (po: PurchaseOrder) => {
    const activeBills = (po.bills || []).filter((b) => b.status !== 'Cancelled');
    let totalPaid = 0;
    for (const b of activeBills) {
      const paid = b.payments
        ? b.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)
        : (Number(b.totalPaid) || 0);
      totalPaid += paid;
    }
    return { activeBills, totalPaid: Math.round(totalPaid * 100) / 100 };
  };

  // Helper to determine if all bills for a PO are paid
  const isPOFullyPaid = (po: PurchaseOrder): boolean => {
    const { activeBills } = getPOPaymentSummary(po);
    if (activeBills.length === 0) return false;
    return activeBills.every((b) => {
      const totalPaid = b.payments
        ? b.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)
        : (Number(b.totalPaid) || 0);
      const bAmt = Number(b.amount) || 0;
      return b.status === 'Paid' || totalPaid >= bAmt;
    });
  };

  const hasAnyUnpaidBill = (po: PurchaseOrder): boolean => {
    const { activeBills } = getPOPaymentSummary(po);
    return activeBills.some((b) => {
      const totalPaid = b.payments
        ? b.payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)
        : (Number(b.totalPaid) || 0);
      const bAmt = Number(b.amount) || 0;
      return b.status !== 'Paid' && totalPaid < bAmt;
    });
  };

  // Compute a single most-specific badge for the PO status column
  const getPOStatusCell = (po: PurchaseOrder) => {
    if (po.status === 'Received' || po.status === 'Partially Received') {
      if (isPOFullyPaid(po)) {
        return <Badge className="bg-teal-100 text-teal-800 hover:bg-teal-100 border-teal-200">Paid</Badge>;
      }
      if (hasAnyUnpaidBill(po)) {
        const { activeBills, totalPaid } = getPOPaymentSummary(po);
        const isPartial = totalPaid > 0 || activeBills.some((b) => b.status === 'Partial');
        if (isPartial) {
          return <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 border-amber-200">Partial Payment</Badge>;
        }
        return <Badge className="bg-orange-100 text-orange-800 hover:bg-orange-100 border-orange-200">Unpaid</Badge>;
      }
    }
    return getStatusBadge(po.status);
  };

  const columns: ColumnDef<PurchaseOrder>[] = [
    {
      accessorKey: 'orderNumber',
      header: 'Bill / Ref #',
      cell: ({ row }) => {
        const firstBill = row.original.bills?.find(b => b.status !== 'Cancelled') || row.original.bills?.[0];
        return firstBill?.invoiceNumber ? (
          <div>
            <span className="font-bold text-slate-900 font-mono text-xs">{firstBill.invoiceNumber}</span>
            <span className="block text-[10px] text-slate-400 font-mono">{row.original.orderNumber}</span>
          </div>
        ) : (
          <span className="font-bold text-slate-900 font-mono text-xs">
            {row.original.orderNumber}
          </span>
        );
      }
    },
    {
      id: 'poType',
      header: 'Type',
      cell: ({ row }) => {
        const type = getPurchaseOrderType(row.original);
        return type === 'MATERIAL' ? (
          <Badge className="bg-amber-50 text-amber-800 border-amber-300 font-semibold text-[11px] hover:bg-amber-50 shadow-xs">
            📦 Material
          </Badge>
        ) : (
          <Badge className="bg-indigo-50 text-indigo-800 border-indigo-200 font-semibold text-[11px] hover:bg-indigo-50 shadow-xs">
            💊 Medicine
          </Badge>
        );
      }
    },
    {
      accessorKey: 'supplier',
      header: 'Supplier',
      cell: ({ row }) => (
        <span className="font-semibold text-slate-800 text-sm">
          {row.original.supplier?.name || '—'}
        </span>
      )
    },
    {
      accessorKey: 'orderDate',
      header: 'Bill Date',
      cell: ({ row }) => (
        <span className="text-slate-600 text-xs font-mono">
          {formatDateDMY(row.original.orderDate)}
        </span>
      )
    },
    {
      id: 'itemCount',
      header: 'Items',
      cell: ({ row }) => {
        const count = row.original.items?.length || 0;
        const isMat = getPurchaseOrderType(row.original) === 'MATERIAL';
        return (
          <span className="text-slate-700 text-xs font-medium">
            {count} {isMat ? (count === 1 ? 'material' : 'materials') : (count === 1 ? 'item' : 'items')}
          </span>
        );
      }
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => getPOStatusCell(row.original)
    },
    {
      id: 'actions',
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => {
        const po = row.original;
        return (
          <div className="flex items-center justify-end gap-1.5">
            {/* View PO */}
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 text-slate-600 hover:bg-slate-100"
              title="View PO Details"
              onClick={() => openViewDrawer(po)}
            >
              <Eye className="w-4 h-4" />
            </Button>

            {/* Draft Actions: Edit, Place Order, Cancel */}
            {po.status === 'Draft' && (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-indigo-600 hover:bg-indigo-50"
                  title="Edit Draft PO"
                  onClick={() => openEditDrawer(po)}
                >
                  <Edit2 className="w-4 h-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-sky-600 hover:bg-sky-50"
                  title="Place Order (Draft → Ordered)"
                  onClick={() => setConfirmStatusAction({ po, targetStatus: 'Ordered' })}
                >
                  <Send className="w-4 h-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-rose-500 hover:bg-rose-50"
                  title="Cancel Draft PO"
                  onClick={() => setConfirmStatusAction({ po, targetStatus: 'Cancelled' })}
                >
                  <XCircle className="w-4 h-4" />
                </Button>
              </>
            )}

            {/* Ordered Actions: Receive / Collect Goods, Cancel */}
            {po.status === 'Ordered' && (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                  title="Receive / Collect Goods"
                  onClick={() => setReceiveTargetOrder(po)}
                >
                  <Receipt className="w-4 h-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-rose-500 hover:bg-rose-50"
                  title="Cancel Ordered PO"
                  onClick={() => setConfirmStatusAction({ po, targetStatus: 'Cancelled' })}
                >
                  <XCircle className="w-4 h-4" />
                </Button>
              </>
            )}

            {/* Partially Received Action: Receive Remaining Goods, Bill & Payment */}
            {po.status === 'Partially Received' && (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-8 w-8 text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                  title="Receive / Collect Remaining Goods"
                  onClick={() => setReceiveTargetOrder(po)}
                >
                  <Receipt className="w-4 h-4" />
                </Button>
                {!isPOFullyPaid(po) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-teal-600 hover:text-teal-700 hover:bg-teal-50"
                    title="Bill & Payment"
                    onClick={() => openBillPaymentModal(po)}
                  >
                    <HandCoins className="w-4 h-4" />
                  </Button>
                )}
              </>
            )}

            {/* Collected (Received) Action: Bill & Payment — only if not yet fully paid */}
            {po.status === 'Received' && !isPOFullyPaid(po) && (
              <Button
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-teal-600 hover:text-teal-700 hover:bg-teal-50"
                title="Bill & Payment"
                onClick={() => openBillPaymentModal(po)}
              >
                <HandCoins className="w-4 h-4" />
              </Button>
            )}
          </div>
        );
      }
    }
  ];

  return (
    <div className="space-y-4">
      {/* 2-Option Split Tabs: Items / Medicines PO vs Materials PO */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 bg-white p-2.5 sm:p-3 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="grid grid-cols-3 sm:flex sm:items-center gap-1 sm:gap-1.5 w-full sm:w-auto p-1 bg-slate-100/90 rounded-xl border border-slate-200/70">
          <button
            type="button"
            onClick={() => setPoCategoryFilter('all')}
            className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${poCategoryFilter === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
              }`}
          >
            <span className="sm:hidden">All</span>
            <span className="hidden sm:inline">All Bills</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none shrink-0 ${poCategoryFilter === 'all' ? 'bg-slate-100 text-slate-800 font-bold' : 'bg-slate-200/70 text-slate-600'}`}>
              {orders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPoCategoryFilter('item')}
            className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${poCategoryFilter === 'item'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-indigo-700'
              }`}
          >
            <span className="shrink-0 text-xs">💊</span>
            <span className="sm:hidden">Medicines</span>
            <span className="hidden sm:inline">Medicine Bills</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none shrink-0 ${poCategoryFilter === 'item' ? 'bg-indigo-100 text-indigo-800 font-bold' : 'bg-slate-200/70 text-slate-600'}`}>
              {orders.filter(po => getPurchaseOrderType(po) === 'MEDICINE').length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setPoCategoryFilter('material')}
            className={`flex items-center justify-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${poCategoryFilter === 'material'
                ? 'bg-white text-amber-800 shadow-xs'
                : 'text-slate-600 hover:text-amber-800'
              }`}
          >
            <span className="shrink-0 text-xs">📦</span>
            <span className="sm:hidden">Materials</span>
            <span className="hidden sm:inline">Material Bills</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] leading-none shrink-0 ${poCategoryFilter === 'material' ? 'bg-amber-100 text-amber-800 font-bold' : 'bg-slate-200/70 text-slate-600'}`}>
              {orders.filter(po => getPurchaseOrderType(po) === 'MATERIAL').length}
            </span>
          </button>
        </div>

        {/* Single Record Bill & Stock Button */}
        <div className="w-full sm:w-auto">
          <Button
            onClick={() => openCreateDrawer()}
            className="w-full sm:w-auto bg-teal-600 hover:bg-teal-700 shadow-sm text-white font-medium text-xs h-9 sm:h-8 px-3.5 flex items-center justify-center"
            title="Enter supplier physical bill & receive stock"
          >
            <Plus className="w-3.5 h-3.5 mr-1.5 shrink-0" /> Record Bill & Stock
          </Button>
        </div>
      </div>

      <DataTableToolbar
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder={poCategoryFilter === 'material' ? 'Search Material Bills...' : poCategoryFilter === 'item' ? 'Search Medicine Bills...' : 'Search Bills...'}
        filterSlot={
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={poSupplierFilter} onValueChange={setPoSupplierFilter}>
              <SelectTrigger className="w-full sm:w-[170px] h-9 bg-slate-50/50 text-xs font-medium">
                <SelectValue placeholder="All Suppliers" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Suppliers</SelectItem>
                {suppliers.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full sm:w-[160px] h-9 bg-slate-50/50 text-xs font-medium">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="Paid">Paid</SelectItem>
                <SelectItem value="Unpaid">Unpaid</SelectItem>
                <SelectItem value="Partial Payment">Partial Payment</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
        exportOptions={{
          pdf: true,
          excel: true,
          csv: true,
          onExport: (format) => {
            const query = new URLSearchParams({
              format,
              ...(search ? { search } : {}),
              ...(statusFilter && statusFilter !== 'all' ? { status: statusFilter } : {})
            }).toString();
            api.download(`/api/purchase-orders/export?${query}`, `purchase_orders_export.${format === 'xlsx' ? 'xlsx' : format}`);
          }
        }}
      />

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <DataTable
          columns={columns}
          data={filteredOrders}
          loading={isLoading}
          emptyState={
            <DataTableEmpty
              icon={ShoppingCart}
              title="No supplier bills / orders found"
              description="Record a supplier physical bill to add stock and track partial payments."
              action={
                <Button onClick={() => openCreateDrawer()} size="sm" className="mt-2">
                  <Plus className="w-4 h-4 mr-1.5" /> Record Bill & Stock
                </Button>
              }
            />
          }
        />
      </div>

      {/* Receive Goods Dialog */}
      <ReceiveGoodsDialog
        open={!!receiveTargetOrder}
        onOpenChange={(open) => !open && setReceiveTargetOrder(null)}
        purchaseOrder={receiveTargetOrder}
        onSuccess={() => {
          fetchOrders();
          loadDependencies();
          onGoodsReceived?.();
        }}
      />

      {/* Create / Edit / View PO Drawer */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="right" size="lg" className="sm:max-w-xl bg-white border-l shadow-2xl p-0 flex flex-col">
          <div className="px-6 py-5 border-b bg-slate-50/60">
            <div className="flex items-center gap-2">
              <h3 className="text-lg font-bold text-slate-900">
                {drawerMode === 'create'
                  ? (poType === 'MATERIAL' ? 'Record Material Bill & Stock' : 'Record Medicine Bill & Stock')
                  : drawerMode === 'edit'
                    ? `Edit ${poType === 'MATERIAL' ? 'Material' : 'Item'} Bill: ${selectedOrder?.orderNumber}`
                    : `Stock Bill: ${selectedOrder?.orderNumber}`}
              </h3>
              <Badge className={poType === 'MATERIAL' ? 'bg-amber-100 text-amber-800 border-amber-300 font-semibold' : 'bg-indigo-100 text-indigo-800 border-indigo-200 font-semibold'}>
                {poType === 'MATERIAL' ? '📦 Material' : '💊 Medicine / Item'}
              </Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {drawerMode === 'create'
                ? 'Enter items, qty, and prices from the physical supplier bill. Saving immediately adds stock to inventory.'
                : drawerMode === 'edit'
                  ? 'Update draft quantities and prices.'
                  : `Bill Date: ${selectedOrder ? formatDateDMY(selectedOrder.orderDate) : ''}`}
            </p>
          </div>

          <SheetScrollArea className="p-6 flex-1">
            <div className="space-y-6">
              {drawerMode === 'view' && selectedOrder ? (
                <>
                  <DrawerSection title="Header Details">
                    <div className="grid grid-cols-2 gap-4">
                      <ReadOnlyField label="Bill Ref #" value={selectedOrder.orderNumber} isMono />
                      <div className="space-y-1">
                        <Label className="text-xs text-slate-500">Status</Label>
                        <div>{getStatusBadge(selectedOrder.status)}</div>
                      </div>
                      <ReadOnlyField
                        label="Bill Type"
                        value={getPurchaseOrderType(selectedOrder) === 'MATERIAL' ? '📦 Dental Material Bill' : '💊 Medicine / Item Bill'}
                      />
                      <ReadOnlyField label="Supplier" value={selectedOrder.supplier?.name || '—'} />
                      <ReadOnlyField
                        label="Bill Date"
                        value={formatDateDMY(selectedOrder.orderDate)}
                      />
                      {selectedOrder.notes && (
                        <div className="col-span-2">
                          <ReadOnlyField label="Notes" value={cleanPONotes(selectedOrder.notes) || '—'} />
                        </div>
                      )}
                    </div>
                  </DrawerSection>

                  <DrawerSection title="Bill Items">
                    <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                      <table className="w-full text-left">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="py-2.5 px-3">
                              {getPurchaseOrderType(selectedOrder) === 'MATERIAL' ? 'Dental Material / Supply' : 'Medicine / Item'}
                            </th>
                            <th className="py-2.5 px-3 text-center">Qty</th>
                            <th className="py-2.5 px-3 text-right">Unit Cost</th>
                            <th className="py-2.5 px-3 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {selectedOrder.items?.map((item) => {
                            const qty = item.receivedQuantity > 0 ? item.receivedQuantity : item.orderedQuantity;
                            const lineTotal = Math.round((qty * (item.unitCost || 0)) * 100) / 100;
                            return (
                              <tr key={item.id} className="hover:bg-slate-50/50">
                                <td className="py-2 px-3 font-semibold text-slate-800">
                                  {item.medicine?.name || 'Medicine'}
                                </td>
                                <td className="py-2 px-3 text-center font-bold text-slate-800">
                                  {qty}
                                </td>
                                <td className="py-2 px-3 text-right text-slate-600 font-mono whitespace-nowrap">
                                  ₹{item.unitCost.toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-right font-semibold text-slate-800 font-mono whitespace-nowrap">
                                  ₹{lineTotal.toFixed(2)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </DrawerSection>

                  {/* Supplier Bills & Invoices Section (Phase C) */}
                  <DrawerSection title="Supplier Bills & Payments">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-slate-500">
                          Invoice and payment details recorded for this stock bill.
                        </span>
                        {['Partially Received', 'Received'].includes(selectedOrder.status) && !isPOFullyPaid(selectedOrder) && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs font-semibold text-teal-700 bg-teal-50 border-teal-200 hover:bg-teal-100"
                            onClick={() => openBillPaymentModal(selectedOrder)}
                          >
                            + Bill & Payment
                          </Button>
                        )}
                      </div>

                      {(!selectedOrder.bills || selectedOrder.bills.length === 0) ? (
                        <div className="p-4 border border-dashed border-slate-200 rounded-xl text-center text-xs text-slate-400 bg-slate-50/50">
                          No supplier bills captured yet for this stock bill.
                        </div>
                      ) : (
                        <div className="border border-slate-200 rounded-xl overflow-x-auto text-xs">
                          <table className="w-full text-left">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                              <tr>
                                <th className="py-2.5 px-3">Invoice #</th>
                                <th className="py-2.5 px-3">Date</th>
                                <th className="py-2.5 px-3 text-right">Bill Amount</th>
                                <th className="py-2.5 px-3 text-right">Paid</th>
                                <th className="py-2.5 px-3 text-right">Balance</th>
                                <th className="py-2.5 px-3 text-center">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {selectedOrder.bills.map((bill) => {
                                const totalPaid = bill.payments ? bill.payments.reduce((s, p) => s + p.amount, 0) : (bill.totalPaid || 0);
                                const balance = Math.max(0, Math.round((bill.amount - totalPaid) * 100) / 100);

                                return (
                                  <tr key={bill.id} className="hover:bg-slate-50/50">
                                    <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                      {bill.invoiceNumber}
                                    </td>
                                    <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                                      {formatDateDMY(bill.invoiceDate)}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-800">
                                      ₹{bill.amount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                                      ₹{totalPaid.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-700">
                                      ₹{balance.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                    </td>
                                    <td className="py-2.5 px-3 text-center">
                                      <Badge
                                        variant="outline"
                                        className={`text-[10px] font-bold ${bill.status === 'Paid'
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                          : (bill.status === 'Partial' || (totalPaid > 0 && balance > 0))
                                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                                            : bill.status === 'Cancelled'
                                              ? 'bg-slate-100 text-slate-500'
                                              : 'bg-rose-50 text-rose-700 border-rose-200'
                                          }`}
                                      >
                                        {bill.status === 'Partial' || (bill.status !== 'Cancelled' && totalPaid > 0 && balance > 0)
                                          ? 'Partial Payment'
                                          : bill.status}
                                      </Badge>
                                    </td>

                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </DrawerSection>
                </>
              ) : (
                <>
                  {/* Create / Edit Form */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* PO Type Toggle */}
                    <div className="col-span-1 sm:col-span-2 space-y-1.5">
                      <Label className="text-xs font-semibold text-slate-600 uppercase">
                        {drawerMode === 'create' ? 'Bill Type' : 'Purchase Order Type'} <span className="text-rose-500">*</span>
                      </Label>
                      <div className="grid grid-cols-2 gap-2 sm:gap-3 p-1 bg-slate-100/80 rounded-xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => handlePOTypeChange('MEDICINE')}
                          className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${poType === 'MEDICINE'
                              ? 'bg-white text-indigo-700 shadow-sm border border-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          <span className="text-sm shrink-0">💊</span>
                          <span className="sm:hidden">Medicine</span>
                          <span className="hidden sm:inline">{drawerMode === 'create' ? 'Medicine / Item' : 'Item / Medicine PO'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePOTypeChange('MATERIAL')}
                          className={`flex items-center justify-center gap-1.5 sm:gap-2 py-2 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${poType === 'MATERIAL'
                              ? 'bg-white text-amber-700 shadow-sm border border-slate-200'
                              : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          <span className="text-sm shrink-0">📦</span>
                          <span className="sm:hidden">Material</span>
                          <span className="hidden sm:inline">{drawerMode === 'create' ? 'Dental Material' : 'Dental Material PO'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold text-slate-600 uppercase">
                        Supplier <span className="text-rose-500">*</span>
                      </Label>
                      <Select value={poSupplierId} onValueChange={setPoSupplierId}>
                        <SelectTrigger className="h-10 text-sm">
                          <SelectValue placeholder="Select active supplier" />
                        </SelectTrigger>
                        <SelectContent>
                          {suppliers.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold text-slate-600 uppercase">
                        {drawerMode === 'create' ? 'Bill Date' : 'Order Date'} <span className="text-rose-500">*</span>
                      </Label>
                      <Input
                        type="date"
                        value={poOrderDate}
                        onChange={(e) => setPoOrderDate(e.target.value)}
                        className="h-10 text-sm font-mono"
                      />
                    </div>

                    {drawerMode === 'create' && (
                      <div className="col-span-1 sm:col-span-2 space-y-1.5">
                        <Label className="text-xs font-semibold text-slate-600 uppercase">
                          Physical Bill / Invoice Number
                        </Label>
                        <Input
                          value={directInvoiceNumber}
                          onChange={(e) => setDirectInvoiceNumber(e.target.value)}
                          placeholder="e.g. INV-001 (leave blank to auto-number)"
                          className="h-10 text-sm font-mono"
                        />
                      </div>
                    )}

                    {drawerMode !== 'create' && (
                      <>
                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold text-slate-600 uppercase">
                            Category
                          </Label>
                          <Select
                            value={itemCategoryFilter}
                            onValueChange={(val) => {
                              setItemCategoryFilter(val);
                              setItemDosageFilter('all');
                            }}
                          >
                            <SelectTrigger className="h-10 text-sm bg-white">
                              <SelectValue placeholder="All Categories" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Categories</SelectItem>
                              {availableCategoriesForPO.map((c) => (
                                <SelectItem key={c.id} value={c.id}>
                                  {c.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs font-semibold text-slate-600 uppercase">
                            {poType === 'MATERIAL' ? 'Material Form' : 'Dosage Form'}
                          </Label>
                          <Select value={itemDosageFilter} onValueChange={setItemDosageFilter}>
                            <SelectTrigger className="h-10 text-sm bg-white">
                              <SelectValue placeholder="All Forms" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All Forms</SelectItem>
                              {availableDosageFormsForPO.map((f) => (
                                <SelectItem key={f} value={f}>
                                  {f}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </>
                    )}

                    <div className="col-span-1 sm:col-span-2 space-y-1.5">
                      <Label className="text-xs font-semibold text-slate-600 uppercase">Notes</Label>
                      <Input
                        value={poNotes}
                        onChange={(e) => setPoNotes(e.target.value)}
                        placeholder={drawerMode === 'create' ? 'Optional bill remarks' : 'Optional remarks or delivery instructions'}
                        className="h-10 text-sm"
                      />
                    </div>
                  </div>

                  {/* Line items table */}
                  <div className="space-y-3 pt-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {drawerMode === 'create'
                          ? (poType === 'MATERIAL' ? 'Bill Dental Materials' : 'Bill Medicines / Items')
                          : (poType === 'MATERIAL' ? 'Ordered Dental Materials' : 'Ordered Medicines / Items')} ({poItems.length})
                      </Label>
                      <div className="flex items-center gap-2">
                        {drawerMode !== 'create' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleAddAllActiveItems}
                            className={`h-8 px-2.5 text-xs font-medium ${poType === 'MATERIAL'
                                ? 'text-amber-800 hover:text-amber-900 hover:bg-amber-50 border-amber-200'
                                : 'text-indigo-700 hover:text-indigo-800 hover:bg-indigo-50 border-indigo-200'
                              }`}
                            title={`Auto-fill all active catalog ${poType === 'MATERIAL' ? 'materials' : 'medicines'}`}
                          >
                            + Add All {poType === 'MATERIAL' ? 'Materials' : 'Medicines'}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleAddItemRow}
                          className="h-8 px-2.5 text-xs text-teal-700 hover:text-teal-800 hover:bg-teal-50"
                        >
                          <Plus className="w-3.5 h-3.5 mr-1" /> Add Row
                        </Button>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-xl overflow-x-auto bg-white">
                      <table className="w-full text-left text-xs min-w-[400px]">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                          <tr>
                            <th className="py-2 px-3">{poType === 'MATERIAL' ? 'Dental Material / Supply' : 'Medicine / Item'}</th>
                            <th className="py-2 px-2 w-20 text-center">{drawerMode === 'create' ? 'Qty' : 'Ordered Qty'}</th>
                            <th className="py-2 px-2 w-24 text-right">Price (₹)</th>
                            <th className="py-2 px-2 w-24 text-right">Total (₹)</th>
                            <th className="py-2 px-1 w-9 text-center"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {poItems.map((item, idx) => {
                            const lineTotal = Math.round(((Number(item.orderedQuantity) || 0) * (Number(item.unitCost) || 0)) * 100) / 100;
                            return (
                            <tr key={idx}>
                              <td className="p-2">
                                <Select
                                  value={item.medicineId}
                                  onValueChange={(val) => handleItemChange(idx, 'medicineId', val)}
                                >
                                  <SelectTrigger className="h-8 text-xs bg-white">
                                    <SelectValue placeholder={poType === 'MATERIAL' ? "Select material" : "Select medicine"} />
                                  </SelectTrigger>
                                  <SelectContent className="max-h-60">
                                    {(() => {
                                      const rowPool = filteredMedicinesForPO.slice();
                                      if (item.medicineId && !rowPool.some(m => m.id === item.medicineId)) {
                                        const currentMed = medicines.find(m => m.id === item.medicineId);
                                        if (currentMed) rowPool.unshift(currentMed);
                                      }
                                      if (rowPool.length === 0) {
                                        return (
                                          <div className="p-3 text-xs text-slate-400 text-center">
                                            No {poType === 'MATERIAL' ? 'materials' : 'medicines'} match filters
                                          </div>
                                        );
                                      }
                                      return rowPool.map((m) => (
                                        <SelectItem key={m.id} value={m.id}>
                                          {m.name}
                                        </SelectItem>
                                      ));
                                    })()}
                                  </SelectContent>
                                </Select>
                              </td>
                              <td className="p-2">
                                <Input
                                  type="number"
                                  min="1"
                                  value={item.orderedQuantity}
                                  onChange={(e) =>
                                    handleItemChange(idx, 'orderedQuantity', parseInt(e.target.value, 10) || 0)
                                  }
                                  className="h-8 text-center text-xs font-bold"
                                />
                              </td>
                              <td className="p-2">
                                <Input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  placeholder="0"
                                  value={item.unitCost === 0 ? '' : item.unitCost}
                                  onChange={(e) =>
                                    handleItemChange(idx, 'unitCost', e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0))
                                  }
                                  className="h-8 text-right text-xs font-mono"
                                />
                              </td>
                              <td className="p-2 text-right font-mono font-semibold text-slate-700 whitespace-nowrap">
                                ₹{lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-2 text-center">
                                {poItems.length > 1 && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7 text-rose-500 hover:bg-rose-50"
                                    onClick={() => handleRemoveItemRow(idx)}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {drawerMode === 'create' && (
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-600">Calculated Items Total</span>
                          <span className="font-mono font-bold text-slate-900">
                            ₹{poItemsSubtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-200/70">
                          <div>
                            <Label className="text-xs font-semibold text-slate-700">Bill Total (₹)</Label>
                            <p className="text-[11px] text-slate-500">Auto-calculated from item prices (editable if bill total differs)</p>
                          </div>
                          <div className="w-40 shrink-0">
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="0.00"
                              value={directBillAmountOverride !== '' ? directBillAmountOverride : (poItemsSubtotal > 0 ? String(poItemsSubtotal) : '')}
                              onChange={(e) => setDirectBillAmountOverride(e.target.value)}
                              className="h-9 text-sm font-mono font-bold text-right bg-white"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </SheetScrollArea>

          <DrawerFooterActions>
            {drawerMode === 'view' ? (
              <div className="flex items-center justify-between w-full">
                <Button variant="outline" onClick={() => setDrawerOpen(false)}>
                  Close
                </Button>
                {selectedOrder && (selectedOrder.status === 'Ordered' || selectedOrder.status === 'Partially Received') && (
                  <Button
                    onClick={() => {
                      const po = selectedOrder;
                      setDrawerOpen(false);
                      setReceiveTargetOrder(po);
                    }}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-xs"
                  >
                    <Receipt className="w-4 h-4 mr-1.5" /> Collect Goods
                  </Button>
                )}
                {selectedOrder && selectedOrder.status === 'Draft' && (
                  <Button
                    onClick={() => {
                      setDrawerMode('edit');
                    }}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-xs"
                  >
                    <Edit2 className="w-4 h-4 mr-1.5" /> Edit Draft
                  </Button>
                )}
              </div>
            ) : (
              <>
                <Button variant="outline" onClick={() => setDrawerOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSavePO}
                  disabled={isSaving}
                  className="bg-teal-600 hover:bg-teal-700 text-white font-medium"
                >
                  {isSaving ? 'Saving...' : drawerMode === 'create' ? 'Save & Receive Stock' : 'Update PO'}
                </Button>
              </>
            )}
          </DrawerFooterActions>
        </SheetContent>
      </Sheet>

      {/* Status Transition Confirmation Modal (Ordered or Cancelled) */}
      <Dialog open={!!confirmStatusAction} onOpenChange={(open) => !open && setConfirmStatusAction(null)}>
        <DialogContent className="sm:max-w-[420px] bg-white rounded-2xl p-6">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold text-slate-900">
              {confirmStatusAction?.targetStatus === 'Ordered' ? 'Place Purchase Order?' : 'Cancel Purchase Order?'}
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-500 pt-2 leading-relaxed">
              {confirmStatusAction?.targetStatus === 'Ordered' ? (
                <>
                  Placing <strong className="text-slate-800">{confirmStatusAction.po.orderNumber}</strong> marks it as ordered from the supplier.
                  <br /><br />
                  Note: Medicine stock will NOT increase until goods are physically received.
                </>
              ) : (
                <>
                  Are you sure you want to cancel <strong className="text-slate-800">{confirmStatusAction?.po.orderNumber}</strong>?
                  <br /><br />
                  This action cannot be undone. Historical records will remain.
                </>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0 pt-3">
            <DialogClose asChild>
              <Button variant="outline" disabled={isUpdatingStatus}>
                Back
              </Button>
            </DialogClose>
            <Button
              onClick={handleConfirmStatusTransition}
              disabled={isUpdatingStatus}
              className={
                confirmStatusAction?.targetStatus === 'Ordered'
                  ? 'bg-sky-600 hover:bg-sky-700 text-white font-semibold'
                  : 'bg-rose-600 hover:bg-rose-700 text-white font-semibold'
              }
            >
              {isUpdatingStatus ? 'Updating...' : confirmStatusAction?.targetStatus === 'Ordered' ? 'Yes, Place Order' : 'Yes, Cancel PO'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Record Supplier Payment Dialog */}
      <RecordSupplierPaymentDialog
        open={!!paymentTargetBill}
        onOpenChange={(open) => !open && setPaymentTargetBill(null)}
        bill={paymentTargetBill}
        onSuccess={() => {
          fetchOrders();
          if (selectedOrder) {
            api.get<PurchaseOrder>(`/api/purchase-orders/${selectedOrder.id}`).then((po) => {
              setSelectedOrder(po);
            }).catch(console.error);
          }
        }}
      />

      {/* View Payments Ledger Modal */}
      <SupplierBillPaymentsModal
        open={!!viewPaymentsBill}
        onOpenChange={(open) => !open && setViewPaymentsBill(null)}
        bill={viewPaymentsBill}
      />

      {/* Unified Supplier Bill & Payment Modal */}
      <Dialog open={!!billPaymentPO} onOpenChange={(open) => !open && setBillPaymentPO(null)}>
        <DialogContent className="sm:max-w-[560px] bg-white rounded-2xl p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader className="mb-2">
            <DialogTitle className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <HandCoins className="w-5 h-5 text-teal-600" />
              Supplier Bill & Payment
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 pt-0.5">
              Manage invoice and payment for <strong className="text-slate-800 font-mono">{billPaymentPO?.orderNumber}</strong> ({billPaymentPO?.supplier?.name})
            </DialogDescription>
          </DialogHeader>

          {/* Show existing bill(s) for partial/full payment; hide adding another bill once an invoice exists */}
          {billPaymentPO?.bills && billPaymentPO.bills.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs mb-2">
              <div className="font-semibold text-slate-800">Invoice Details</div>
              <div className="space-y-2">
                {billPaymentPO.bills.map((b) => {
                  const bPaid = b.payments ? b.payments.reduce((s, p) => s + p.amount, 0) : (b.totalPaid || 0);
                  const bBal = Math.max(0, Math.round((b.amount - bPaid) * 100) / 100);
                  const isSelected = selectedBillToPay === b.id;
                  const isPaid = b.status === 'Paid' || bBal === 0;
                  const isPartial = !isPaid && b.status !== 'Cancelled' && bPaid > 0;
                  return (
                    <div
                      key={b.id}
                      onClick={() => {
                        setSelectedBillToPay(b.id);
                        setPayAmount(bBal > 0 ? bBal : '');
                        setRecordPaymentNow(true);
                      }}
                      className={`p-3 rounded-xl border cursor-pointer transition-colors ${isSelected
                        ? 'border-teal-500 bg-teal-50/60 ring-1 ring-teal-500/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="radio"
                            name="billSelection"
                            checked={isSelected}
                            onChange={() => { }}
                            className="accent-teal-600 shrink-0"
                          />
                          <span className="font-mono font-bold text-slate-900 text-xs whitespace-nowrap">
                            {b.invoiceNumber}
                          </span>
                          <span className="text-slate-500 whitespace-nowrap">
                            • {formatDateDMY(b.invoiceDate)}
                          </span>
                        </div>
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-semibold whitespace-nowrap shrink-0 ${isPaid
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : isPartial
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-orange-50 text-orange-700 border-orange-200'
                            }`}
                        >
                          {isPaid ? 'Paid' : isPartial ? 'Partial Payment' : 'Unpaid'}
                        </Badge>
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2.5 mt-2.5 border-t border-slate-200/70">
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">Bill Total</div>
                          <div className="font-mono font-bold text-slate-900 text-xs mt-0.5 whitespace-nowrap">
                            ₹{b.amount.toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">Paid</div>
                          <div className="font-mono font-bold text-emerald-700 text-xs mt-0.5 whitespace-nowrap">
                            ₹{bPaid.toLocaleString()}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] uppercase tracking-wide text-slate-500 font-medium">Balance</div>
                          <div className="font-mono font-bold text-amber-700 text-xs mt-0.5 whitespace-nowrap">
                            ₹{bBal.toLocaleString()}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!billPaymentPO) return;

              setIsSavingBillPayment(true);
              try {
                let targetBillId: string | null = null;

                // 1. If adding a new bill
                if (selectedBillToPay === 'new') {
                  if (!newBillInvoiceNumber.trim()) {
                    toast.error('Invoice number is required');
                    setIsSavingBillPayment(false);
                    return;
                  }
                  const bAmtNum = typeof newBillAmount === 'number' ? newBillAmount : parseFloat(String(newBillAmount));
                  if (isNaN(bAmtNum) || bAmtNum <= 0) {
                    toast.error('Bill amount must be greater than 0');
                    setIsSavingBillPayment(false);
                    return;
                  }

                  const billRes = await api.post<any>('/api/supplier-bills', {
                    supplierId: billPaymentPO.supplierId,
                    purchaseOrderId: billPaymentPO.id,
                    invoiceNumber: newBillInvoiceNumber.trim(),
                    invoiceDate: newBillDate,
                    amount: bAmtNum,
                    billImageUrl: newBillImageUrl || undefined,
                    notes: newBillNotes.trim() || undefined
                  });

                  targetBillId = billRes?.bill?.id || (billRes as any)?.data?.id || (billRes as any)?.id;
                } else {
                  targetBillId = selectedBillToPay;
                }

                // 2. If recording payment
                if (recordPaymentNow && targetBillId) {
                  const payNum = typeof payAmount === 'number' ? payAmount : parseFloat(String(payAmount));
                  if (!isNaN(payNum) && payNum > 0) {
                    await api.post(`/api/supplier-bills/${targetBillId}/payments`, {
                      amount: payNum,
                      method: payMethod,
                      date: payDate,
                      notes: payNotes.trim() || undefined
                    });
                    toast.success(selectedBillToPay === 'new' ? 'Bill uploaded and payment recorded successfully' : 'Payment recorded successfully');
                  } else {
                    toast.success('Bill saved successfully (no payment recorded)');
                  }
                } else {
                  toast.success('Supplier bill uploaded successfully');
                }

                setBillPaymentPO(null);
                fetchOrders();
                if (selectedOrder && selectedOrder.id === billPaymentPO.id) {
                  const refreshed = await api.get<PurchaseOrder>(`/api/purchase-orders/${selectedOrder.id}`);
                  setSelectedOrder(refreshed);
                }
              } catch (err: any) {
                toast.error(err.response?.data?.error || err.message || 'Operation failed');
              } finally {
                setIsSavingBillPayment(false);
              }
            }}
            className="space-y-4 pt-1 text-xs"
          >
            {/* Section 1: Bill Upload (visible when selectedBillToPay === 'new') */}
            {selectedBillToPay === 'new' && (
              <div className="space-y-3 p-3.5 bg-slate-50/70 border border-slate-200 rounded-xl">
                <div className="font-bold text-slate-800 text-xs flex items-center gap-1.5 uppercase tracking-wide">
                  <FileText className="w-3.5 h-3.5 text-teal-600" />
                  Bill / Invoice Details
                </div>

                {/* Bill Image Upload Dropzone */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-semibold text-slate-700">Upload Physical Bill Image</Label>
                  {!newBillImageUrl ? (
                    <label className="border-2 border-dashed border-teal-300 hover:border-teal-500 bg-white rounded-xl p-3 flex flex-col items-center justify-center cursor-pointer transition-colors group">
                      <div className="w-8 h-8 rounded-full bg-teal-50 flex items-center justify-center text-teal-600 group-hover:scale-105 transition-transform mb-1">
                        <Upload className="w-4 h-4" />
                      </div>
                      <span className="text-xs font-semibold text-slate-800">
                        Click to select bill image
                      </span>
                      <span className="text-[11px] text-slate-400">
                        PNG, JPG, JPEG up to 10MB
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (!file.type.startsWith('image/')) {
                            toast.error('Please upload an image file');
                            return;
                          }
                          setNewBillImageName(file.name);
                          const reader = new FileReader();
                          reader.onload = (event) => {
                            const base64 = event.target?.result as string;
                            setNewBillImageUrl(base64);
                            if (!newBillInvoiceNumber.trim()) {
                              const cleanName = file.name.replace(/\.[^/.]+$/, '');
                              setNewBillInvoiceNumber(cleanName.slice(0, 30));
                            }
                          };
                          reader.readAsDataURL(file);
                        }}
                        className="hidden"
                      />
                    </label>
                  ) : (
                    <div className="bg-teal-50/40 border border-teal-200 rounded-xl p-2 flex items-center justify-between">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={newBillImageUrl}
                          alt="Uploaded bill"
                          className="w-10 h-10 object-cover rounded-lg border border-teal-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {newBillImageName || 'Supplier Bill'}
                          </div>
                          <div className="text-[11px] text-teal-700 font-medium">Ready for saving</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setPreviewBillImage(newBillImageUrl)}
                          className="h-7 text-xs px-2 text-teal-700"
                        >
                          <Eye className="w-3.5 h-3.5 mr-1" /> Preview
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setNewBillImageUrl(null);
                            setNewBillImageName('');
                          }}
                          className="h-7 w-7 p-0 text-slate-400 hover:text-rose-600"
                        >
                          <X className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold text-slate-700">Invoice / Bill Number <span className="text-rose-500">*</span></Label>
                  <Input
                    type="text"
                    placeholder="e.g. INV-2026-041"
                    value={newBillInvoiceNumber}
                    onChange={(e) => setNewBillInvoiceNumber(e.target.value)}
                    className="h-8 text-xs bg-white"
                    required={selectedBillToPay === 'new'}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-slate-700">Invoice Date <span className="text-rose-500">*</span></Label>
                    <Input
                      type="date"
                      value={newBillDate}
                      onChange={(e) => setNewBillDate(e.target.value)}
                      className="h-8 text-xs bg-white"
                      required={selectedBillToPay === 'new'}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs font-semibold text-slate-700">Bill Amount (₹) <span className="text-rose-500">*</span></Label>
                    <Input
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="0.00"
                      value={newBillAmount}
                      onChange={(e) => {
                        const val = e.target.value === '' ? '' : parseFloat(e.target.value);
                        setNewBillAmount(val);
                        // Also sync payAmount if recordPaymentNow is enabled and was matching
                        if (recordPaymentNow && selectedBillToPay === 'new') {
                          setPayAmount(val);
                        }
                      }}
                      className="h-8 text-xs font-mono font-bold bg-white"
                      required={selectedBillToPay === 'new'}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold text-slate-700">Bill Notes</Label>
                  <Input
                    type="text"
                    placeholder="Optional invoice notes or reference"
                    value={newBillNotes}
                    onChange={(e) => setNewBillNotes(e.target.value)}
                    className="h-8 text-xs bg-white"
                  />
                </div>
              </div>
            )}

            {/* Section 2: Payment Details (Integrated in same modal) */}
            <div className="space-y-3 p-3.5 bg-indigo-50/50 border border-indigo-100 rounded-xl">
              <div className="flex items-center justify-between">
                <div className="font-bold text-slate-800 text-xs flex items-center gap-1.5 uppercase tracking-wide">
                  <HandCoins className="w-3.5 h-3.5 text-indigo-600" />
                  Supplier Payment
                </div>
                {selectedBillToPay === 'new' && (
                  <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-700 select-none">
                    <input
                      type="checkbox"
                      checked={recordPaymentNow}
                      onChange={(e) => setRecordPaymentNow(e.target.checked)}
                      className="rounded text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                    />
                    Record payment now
                  </label>
                )}
              </div>

              {(recordPaymentNow || selectedBillToPay !== 'new') && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-slate-700">Payment Amount (₹) <span className="text-rose-500">*</span></Label>
                      <Input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="0.00"
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value === '' ? '' : parseFloat(e.target.value))}
                        className="h-8 text-xs font-mono font-bold bg-white"
                        required={recordPaymentNow || selectedBillToPay !== 'new'}
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-slate-700">Payment Method <span className="text-rose-500">*</span></Label>
                      <Select value={payMethod} onValueChange={(val: 'Cash' | 'UPI') => setPayMethod(val)}>
                        <SelectTrigger className="h-8 text-xs bg-white">
                          <SelectValue placeholder="Select method" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="UPI">UPI</SelectItem>
                          <SelectItem value="Cash">Cash</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-slate-700">Payment Date <span className="text-rose-500">*</span></Label>
                      <Input
                        type="date"
                        value={payDate}
                        onChange={(e) => setPayDate(e.target.value)}
                        className="h-8 text-xs bg-white"
                        required={recordPaymentNow || selectedBillToPay !== 'new'}
                      />
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-semibold text-slate-700">Reference / Notes</Label>
                      <Input
                        type="text"
                        placeholder="e.g. UTR / Cheque #"
                        value={payNotes}
                        onChange={(e) => setPayNotes(e.target.value)}
                        className="h-8 text-xs bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter className="gap-2 sm:gap-0 pt-2">
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={isSavingBillPayment}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                type="submit"
                disabled={isSavingBillPayment}
                className="bg-teal-600 hover:bg-teal-700 text-white font-semibold"
              >
                {isSavingBillPayment
                  ? 'Saving...'
                  : selectedBillToPay !== 'new'
                    ? 'Record Payment'
                    : recordPaymentNow
                      ? 'Save Bill & Record Payment'
                      : 'Save Bill Only'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Full Preview Modal for Bill Images */}
      {previewBillImage && (
        <Dialog open={!!previewBillImage} onOpenChange={(open) => !open && setPreviewBillImage(null)}>
          <DialogContent className="sm:max-w-[700px] p-4 bg-white rounded-2xl shadow-2xl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-teal-600" />
                Supplier Bill Image Preview
              </DialogTitle>
            </DialogHeader>
            <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center p-2">
              <img
                src={previewBillImage}
                alt="Supplier Bill Full Preview"
                className="max-w-full max-h-full object-contain rounded-lg shadow-xs"
              />
            </div>
            <DialogFooter className="pt-2">
              <Button variant="outline" size="sm" onClick={() => setPreviewBillImage(null)}>
                Close Preview
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
