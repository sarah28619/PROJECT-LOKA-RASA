import { Response, NextFunction } from 'express';
import { AuthRequest } from './auth.middleware';
export const adminMiddleware = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ success: false, message: 'Akses khusus Admin!' });
  }
};