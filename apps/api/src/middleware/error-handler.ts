import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { describeDbError } from '../lib/pg-errors.js';
import { MAX_UPLOAD_FILES, MAX_UPLOAD_MB } from '../lib/uploads.js';

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Alamat API tidak ditemukan.' } });
};

/**
 * Error handler terpusat. Detail teknis hanya masuk log; klien menerima pesan umum + requestId
 * supaya struktur database / stack trace tidak bocor.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const requestId = String(req.id ?? '');

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Data yang dikirim tidak valid.',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        requestId,
      },
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details, requestId } });
    return;
  }

  // Error dari body-parser (JSON rusak, body terlalu besar): kesalahan klien, bukan server.
  const parserError = err as { type?: string; status?: number };
  if (typeof parserError.type === 'string' && parserError.status && parserError.status >= 400 && parserError.status < 500) {
    const tooLarge = parserError.status === 413;
    res.status(parserError.status).json({
      error: {
        code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
        message: tooLarge ? 'Data yang dikirim terlalu besar.' : 'Format data tidak valid.',
        requestId,
      },
    });
    return;
  }

  const dbError = describeDbError(err);
  if (dbError) {
    req.log?.warn({ err }, 'Database rule violation');
    res.status(dbError.status).json({ error: { code: dbError.code, message: dbError.message, requestId } });
    return;
  }

  // Upload: file terlalu besar / terlalu banyak (multer).
  const multerError = err as { name?: string; code?: string };
  if (multerError.name === 'MulterError') {
    const tooLarge = multerError.code === 'LIMIT_FILE_SIZE';
    res.status(tooLarge ? 413 : 400).json({
      error: {
        code: 'UPLOAD_INVALID',
        message: tooLarge
          ? `Ukuran foto maksimal ${MAX_UPLOAD_MB} MB per file.`
          : `Unggahan tidak valid. Kirim 1 sampai ${MAX_UPLOAD_FILES} foto sekaligus.`,
        requestId,
      },
    });
    return;
  }

  req.log?.error({ err }, 'Unhandled error');
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: 'Terjadi kesalahan di server. Coba lagi beberapa saat.', requestId },
  });
};
