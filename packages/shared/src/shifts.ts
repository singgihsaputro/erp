import { z } from 'zod';

export const shiftOpenSchema = z.object({
  opening_float: z.number().int('Float must be whole Rupiah').min(0, 'Float cannot be negative').max(100_000_000_000),
});
export type ShiftOpenInput = z.input<typeof shiftOpenSchema>;

export const shiftCloseSchema = z.object({
  counted_cash: z.number().int('Counted cash must be whole Rupiah').min(0, 'Counted cash cannot be negative').max(100_000_000_000),
  note: z.string().trim().max(300).default(''),
});
export type ShiftCloseInput = z.input<typeof shiftCloseSchema>;

export const shiftListQuerySchema = z.object({
  status: z.enum(['open', 'closed']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

export interface ShiftSummary {
  id: number;
  number: string;
  cashier_id: number;
  cashier_name: string;
  status: 'open' | 'closed';
  opening_float: number;
  opened_at: string;
  closed_at: string | null;
  sales_count: number;
  cash_sales: number;
  expected_cash: number;
  counted_cash: number | null;
  /** Counted minus expected: negative is short, positive is over. Null while open. */
  over_short: number | null;
  note: string;
}

export interface ShiftSale {
  id: number;
  number: string;
  total: number;
  created_at: string;
}

export interface ShiftReport extends ShiftSummary {
  dpp: number;
  ppn: number;
  company_name: string;
  sales: ShiftSale[];
}
