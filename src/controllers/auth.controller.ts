import { type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { RowDataPacket } from 'mysql2';
import pool from '../config/index';
import { registerSchema, loginSchema } from '../Schemas/auth';

const JWT_SECRET = process.env.JWT_SECRET || 'coffee_secret_key';

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = registerSchema.parse(req.body);

    let role = 'user';
    if (
      validatedData.username.toLowerCase().includes('admin') ||
      validatedData.email.toLowerCase().includes('admin')
    ) {
      role = 'admin';
    } else if (validatedData.role) {
      role = validatedData.role.toLowerCase();
    }

    const [existing] = await pool.query<RowDataPacket[]>('SELECT * FROM users WHERE email = ?', [validatedData.email]);
    if (existing.length > 0) {
      res.status(400).json({ success: false, message: 'Email sudah terdaftar!' });
      return;
    }

    const hashedPassword = await bcrypt.hash(validatedData.password, 10);

    const [result]: any = await pool.query(
      'INSERT INTO users (username, email, password, role) VALUES (?, ?, ?, ?)',
      [validatedData.username, validatedData.email, hashedPassword, role]
    );

    res.status(201).json({ 
      success: true, 
      message: 'Registrasi berhasil', 
      userId: result.insertId, 
      role: role 
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const validatedData = loginSchema.parse(req.body);

    const [rows] = await pool.query<RowDataPacket[]>('SELECT * FROM users WHERE email = ?', [validatedData.email]);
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

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.status(200).json({
      success: true,
      message: 'Login berhasil',
      token,
      data: { id: user.id, username: user.username, email: user.email, role: user.role }
    });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.errors || error.message });
  }
};

export const logout = async (req: Request, res: Response): Promise<void> => {
  res.status(200).json({ success: true, message: 'Logout berhasil' });
};