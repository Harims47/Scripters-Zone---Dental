import rateLimit, { type Options } from 'express-rate-limit';

const isProduction = process.env.NODE_ENV === 'production';

function createRateLimiter(options: {
  windowMs: number;
  prodMax: number;
  devMax: number;
  message: string;
  skipSuccessfulRequests?: boolean;
  skip?: Options['skip'];
}) {
  return rateLimit({
    windowMs: options.windowMs,
    max: isProduction ? options.prodMax : options.devMax,
    message: { error: options.message },
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
    skip: options.skip,
  });
}

// General protection across all /api routes against automated floods and scanners
// Sized generously so multiple clinic PCs/tabs sharing a single clinic Wi-Fi IP never hit 429
export const apiLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  prodMax: 1200,
  devMax: 3000,
  message: 'Too many requests, please slow down and try again shortly.',
  skip: (req) => req.path === '/health',
});

// Strict brute-force protection on login (only failed attempts count toward the limit)
export const loginLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  prodMax: 10,
  devMax: 1000,
  message: 'Too many failed login attempts, please try again later.',
  skipSuccessfulRequests: true,
});

// Prevent anonymous spam on frontend error logging
export const clientErrorLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  prodMax: 30,
  devMax: 500,
  message: 'Too many error reports submitted, please try again later.',
});

// Protect signed public PDF links from brute-force enumeration
export const publicDocumentLimiter = createRateLimiter({
  windowMs: 5 * 60 * 1000,
  prodMax: 60,
  devMax: 500,
  message: 'Too many document requests, please try again later.',
});

// Protect communication webhook endpoints from bursts
export const webhookLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  prodMax: 120,
  devMax: 1000,
  message: 'Webhook rate limit exceeded.',
});
