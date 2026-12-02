import express, { type Express, type Request, type Response } from 'express';
import 'dotenv/config';
import cors from 'cors';
import path from 'path';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { RowDataPacket } from 'mysql2';
import { v2 as cloudinary } from 'cloudinary';
import streamifier from 'streamifier';

import pool from './config/index';
import { authMiddleware, type AuthRequest } from './middlewares/auth.middleware';
import { adminMiddleware } from './middlewares/adminMiddleware';
import { registerSchema, loginSchema } from './Schemas/auth';
import { productSchema } from './Schemas/productSchema';
import { upload } from './middlewares/uploadMiddleware';

const app: Express = express();
const JWT_SECRET = process.env.JWT_SECRET || 'coffee_secret_key';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

function uploadBufferToCloudinary(
  buffer: Buffer,
  folder = 'loka_rasa/products'
): Promise<string> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: 'image',
      },
      (error, result) => {
        if (error || !result) {
          reject(error || new Error('Gagal mengunggah gambar ke Cloudinary'));
          return;
        }
        resolve(result.secure_url);
      }
    );

    streamifier.createReadStream(buffer).pipe(uploadStream);
  });
}

function resolveRoleByEmail(email: string, fallbackRole?: string): 'admin' | 'user' {
  const normalizedEmail = email.trim().toLowerCase();
  if (normalizedEmail.endsWith('@coffee.com')) {
    return 'admin';
  }
  if (normalizedEmail.endsWith('@gmail.com')) {
    return 'user';
  }
  return fallbackRole?.toLowerCase() === 'admin' ? 'admin' : 'user';
}

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// 1. REGISTER
app.post('/auth/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = registerSchema.parse(req.body);
    const normalizedEmail = validatedData.email.trim().toLowerCase();
    const role = resolveRoleByEmail(normalizedEmail, validatedData.role);

    const [existing] = await pool.query<RowDataPacket[]>('SELECT * FROM users WHERE email = ?', [normalizedEmail]);
    if (existing.length > 0) {
      res.status(400).json({ success: false, message: 'Email sudah terdaftar!' });
      return;
    }

    const hashedPassword = await bcrypt.hash(validatedData.password, 10);

    const [result]: any = await pool.query(
      'INSERT INTO users (username, email, password, role) VALUES (?, ?, ?, ?)',
      [validatedData.username.trim(), normalizedEmail, hashedPassword, role]
    );

    res.status(201).json({
      success: true,
      message: 'Registrasi berhasil',
      userId: result.insertId,
      role,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
});

// 2. LOGIN
app.post('/auth/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = loginSchema.parse(req.body);
    const normalizedEmail = validatedData.email.trim().toLowerCase();

    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM users WHERE email = ?', [normalizedEmail]);
    if (rows.length === 0) {
      res.status(401).json({ success: false, message: 'Email atau password salah!' });
      return;
    }

    const user = rows[0];
    const isMatch = await bcrypt.compare(validatedData.password, user.password);
    if (!isMatch) {
      res.status(401).json({ success: false, message: 'Email atau password salah!' });
      return;
    }

    const effectiveRole = resolveRoleByEmail(normalizedEmail, user.role);

    const token = jwt.sign(
      { id: user.id, email: user.email, role: effectiveRole },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.status(200).json({
      success: true,
      message: 'Login berhasil',
      token,
      role: effectiveRole,
      data: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: effectiveRole,
      },
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
});

// 3. LOGOUT
app.post('/auth/logout', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  res.status(200).json({ success: true, message: 'Logout berhasil' });
});

// ==================== PRODUCTS CRUD ROUTES ====================

// GET ALL PRODUCTS (Lengkap dengan rating & sold_count)
app.get('/products', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(`
      SELECT 
        p.id, 
        p.name AS product, 
        p.price, 
        p.stock, 
        p.description, 
        p.image_url,
        COALESCE(p.rating, 5.0) AS rating,
        COALESCE(p.rating_count, 0) AS rating_count,
        COALESCE(p.sold_count, 0) AS sold_count,
        c.name AS category_name 
      FROM products p
      INNER JOIN categories c ON p.category_id = c.id
      ORDER BY p.id DESC
    `);
    res.status(200).json({ success: true, data: rows });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// CREATE PRODUCT
app.post('/products', authMiddleware, adminMiddleware, upload.single('image'), async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const validatedData = productSchema.parse(req.body);
    const image_url = req.file
      ? await uploadBufferToCloudinary(req.file.buffer, 'loka_rasa/products')
      : null;

    let [categoryRows]: any = await pool.query('SELECT id FROM categories WHERE name = ?', [validatedData.category_name]);
    let category_id;

    if (categoryRows.length > 0) {
      category_id = categoryRows[0].id;
    } else {
      const [newCategory]: any = await pool.query('INSERT INTO categories (name) VALUES (?)', [validatedData.category_name]);
      category_id = newCategory.insertId;
    }

    await pool.query(
      'INSERT INTO products (category_id, name, price, stock, description, image_url) VALUES (?, ?, ?, ?, ?, ?)',
      [category_id, validatedData.name, validatedData.price, validatedData.stock, validatedData.description, image_url]
    );

    res.status(201).json({
      success: true,
      message: 'Produk dan kategori berhasil ditambahkan otomatis!',
      image_url,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
});

// UPDATE PRODUCT
app.put('/products/:id', authMiddleware, adminMiddleware, upload.single('image'), async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const validatedData = productSchema.parse(req.body);

    const [existing] = await pool.query<RowDataPacket[]>('SELECT * FROM products WHERE id = ?', [id]);
    if (existing.length === 0) {
      res.status(404).json({ success: false, message: 'Produk tidak ditemukan!' });
      return;
    }

    let [categoryRows]: any = await pool.query('SELECT id FROM categories WHERE name = ?', [validatedData.category_name]);
    let category_id;

    if (categoryRows.length > 0) {
      category_id = categoryRows[0].id;
    } else {
      const [newCategory]: any = await pool.query('INSERT INTO categories (name) VALUES (?)', [validatedData.category_name]);
      category_id = newCategory.insertId;
    }

    let image_url = existing[0].image_url;
    if (req.file) {
      image_url = await uploadBufferToCloudinary(req.file.buffer, 'loka_rasa/products');
    }

    await pool.query(
      'UPDATE products SET category_id = ?, name = ?, price = ?, stock = ?, description = ?, image_url = ? WHERE id = ?',
      [category_id, validatedData.name, validatedData.price, validatedData.stock, validatedData.description, image_url, id]
    );

    res.status(200).json({
      success: true,
      message: 'Produk berhasil diperbarui!',
      image_url,
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
});

// CHECKOUT: Tambah sold_count & kurangi stok saat pembelian
app.post('/products/checkout', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    for (const item of items) {
      const productId = Number(item.product_id);
      const qty = Math.max(1, Number(item.quantity || 1));
      if (!productId) continue;

      await pool.query(
        'UPDATE products SET sold_count = sold_count + ?, stock = GREATEST(0, stock - ?) WHERE id = ?',
        [qty, qty, productId]
      );
    }

    res.status(200).json({ success: true, message: 'Penjualan berhasil dicatat!' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// RATE PRODUCT: Update rata-rata rating & rating_count
app.post('/products/:id/rate', authMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const score = Number(req.body.rating);
    if (!score || score < 1 || score > 5) {
      res.status(400).json({ success: false, message: 'Rating harus antara 1 sampai 5' });
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT COALESCE(rating, 5.0) AS rating, COALESCE(rating_count, 0) AS rating_count FROM products WHERE id = ?',
      [id]
    );
    if (rows.length === 0) {
      res.status(404).json({ success: false, message: 'Produk tidak ditemukan' });
      return;
    }

    const currentRating = Number(rows[0].rating);
    const currentCount = Number(rows[0].rating_count);
    const newCount = currentCount + 1;
    const newAvg =
      currentCount === 0
        ? score
        : Number((((currentRating * currentCount) + score) / newCount).toFixed(1));

    await pool.query(
      'UPDATE products SET rating = ?, rating_count = ? WHERE id = ?',
      [newAvg, newCount, id]
    );

    res.status(200).json({
      success: true,
      rating: newAvg,
      rating_count: newCount,
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE PRODUCT
app.delete('/products/:id', authMiddleware, adminMiddleware, async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const [existing] = await pool.query<RowDataPacket[]>('SELECT * FROM products WHERE id = ?', [id]);

    if (existing.length === 0) {
      res.status(404).json({ success: false, message: 'Produk tidak ditemukan!' });
      return;
    }

    await pool.query('DELETE FROM products WHERE id = ?', [id]);
    res.status(200).json({ success: true, message: 'Produk berhasil dihapus!' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server toko kopi berjalan di port ${PORT}`);
});

