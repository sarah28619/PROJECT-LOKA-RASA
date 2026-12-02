import { type Request, type Response } from 'express';
import { RowDataPacket } from 'mysql2';
import fs from 'fs';
import path from 'path';
import pool from '../config/index';
import { productSchema } from '../Schemas/productSchema';

type CustomizationType = 'sugar' | 'topping' | 'none';

function resolveCustomizationType(categoryName: string): CustomizationType {
  const cat = (categoryName || '').trim().toLowerCase();
  if (cat.includes('kopi') || cat.includes('coffee')) return 'sugar';
  if (
    cat.includes('ice cream') ||
    cat.includes('gelato') ||
    cat.includes('es krim')
  ) {
    return 'topping';
  }
  return 'none';
}

function getCustomizationOptions(type: CustomizationType): string[] {
  switch (type) {
    case 'sugar':
      return ['Gula Sedikit', 'Gula Normal', 'Gula Banyak'];
    case 'topping':
      return ['Choco Chips', 'Caramel Sauce', 'Whipped Cream', 'Cookie Crumbs'];
    case 'none':
    default:
      return [];
  }
}

async function resolveCategoryId(categoryName: string): Promise<number | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT id FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1',
    [categoryName]
  );
  if (!rows || rows.length === 0) return null;
  return Number(rows[0].id);
}

// GET ALL PRODUCTS
export const getProducts = async (req: Request, res: Response): Promise<void> => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`
      SELECT 
        p.id, 
        p.name AS product, 
        p.price, 
        p.stock, 
        p.description, 
        p.image_url, 
        c.name AS category_name 
      FROM products p
      INNER JOIN categories c ON p.category_id = c.id
    `);

    const formatted = rows.map((row) => {
      const customizationType = resolveCustomizationType(row.category_name);
      return {
        ...row,
        customization_type: customizationType,
        customization_options: getCustomizationOptions(customizationType),
      };
    });

    res.status(200).json({ success: true, data: formatted });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// CREATE PRODUCT
export const createProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = productSchema.parse(req.body);
    const categoryId = await resolveCategoryId(validatedData.category_name);

    if (!categoryId) {
      res.status(400).json({
        success: false,
        message: `Kategori "${validatedData.category_name}" tidak ditemukan!`,
      });
      return;
    }

    const image_url = req.file ? req.file.filename : null;

    await pool.query(
      'INSERT INTO products (category_id, name, price, stock, description, image_url) VALUES (?, ?, ?, ?, ?, ?)',
      [
        categoryId,
        validatedData.name,
        validatedData.price,
        validatedData.stock ?? 0,
        validatedData.description ?? '',
        image_url,
      ]
    );

    res.status(201).json({ success: true, message: 'Produk berhasil ditambahkan!' });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
};

// UPDATE PRODUCT
export const updateProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const validatedData = productSchema.parse(req.body);
    const categoryId = await resolveCategoryId(validatedData.category_name);

    if (!categoryId) {
      res.status(400).json({
        success: false,
        message: `Kategori "${validatedData.category_name}" tidak ditemukan!`,
      });
      return;
    }

    const [existing] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM products WHERE id = ?',
      [id]
    );
    if (existing.length === 0) {
      res.status(404).json({ success: false, message: 'Produk tidak ditemukan!' });
      return;
    }

    let image_url = existing[0].image_url;
    if (req.file) {
      if (image_url) {
        const oldPath = path.join(__dirname, '../../uploads', image_url);
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
      }
      image_url = req.file.filename;
    }

    await pool.query(
      'UPDATE products SET category_id = ?, name = ?, price = ?, stock = ?, description = ?, image_url = ? WHERE id = ?',
      [
        categoryId,
        validatedData.name,
        validatedData.price,
        validatedData.stock,
        validatedData.description,
        image_url,
        id,
      ]
    );

    res.status(200).json({ success: true, message: 'Produk berhasil diperbarui!' });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
};

// DELETE PRODUCT
export const deleteProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const [existing] = await pool.query<RowDataPacket[]>(
      'SELECT * FROM products WHERE id = ?',
      [id]
    );

    if (existing.length === 0) {
      res.status(404).json({ success: false, message: 'Produk tidak ditemukan!' });
      return;
    }

    const image_url = existing[0].image_url;
    if (image_url) {
      const filePath = path.join(__dirname, '../../uploads', image_url);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }

    await pool.query('DELETE FROM products WHERE id = ?', [id]);
    res.status(200).json({ success: true, message: 'Produk berhasil dihapus!' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};