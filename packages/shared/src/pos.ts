import { z } from 'zod';

export const posSaleInputSchema = z.object({
  /** Defaults to the default warehouse. */
  warehouse_id: z.number().int().min(1).optional(),
  lines: z
    .array(
      z.object({
        product_id: z.number().int().min(1),
        qty_milli: z.number().int('Quantity must be a whole number of thousandths').min(1, 'Quantity must be above zero').max(1_000_000_000),
      }),
    )
    .min(1, 'The cart is empty')
    .max(200),
  cash_received: z.number().int('Cash must be whole Rupiah').min(0, 'Cash cannot be negative').max(100_000_000_000),
});
export type PosSaleInput = z.input<typeof posSaleInputSchema>;

export const posProductQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  warehouse_id: z.coerce.number().int().min(1).optional(),
});

export const posSaleListQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

export interface PosProduct {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  base_unit: string;
  price: number;
  on_hand_milli: number;
}

export interface PosSaleSummary {
  id: number;
  number: string;
  sale_date: string;
  warehouse_name: string;
  cashier_name: string;
  total: number;
  cash_received: number;
  change_given: number;
  line_count: number;
  created_at: string;
}

export interface PosSaleLine {
  product_id: number;
  sku: string;
  name: string;
  base_unit: string;
  qty_milli: number;
  unit_price: number;
  amount: number;
}

export interface PosSaleDetail extends PosSaleSummary {
  ppn_rate_bp: number;
  dpp: number;
  ppn: number;
  company_name: string;
  company_address: string;
  company_phone: string;
  company_npwp: string;
  lines: PosSaleLine[];
}
