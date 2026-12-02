import { z } from 'zod';

export const productSchema = z.object({
  category_name: z.string().min(1, 'Nama kategori wajib diisi'),
  name: z.string().min(1, 'Nama produk wajib diisi'),
  price: z.coerce.number().min(0, 'Harga harus valid'),
  stock: z.coerce.number().default(0),
  description: z.string().optional().default(''),
});