import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/security.js';
import { geocodeAddress, getRoadRoute, reverseGeocode } from '../services/location.js';
import { asyncHandler } from '../utils/helpers.js';

const router = express.Router();

const locationLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 120,
  keyPrefix: 'location-api',
  message: 'Too many map/location requests. Please wait a moment.',
});

router.use(requireAuth('customer', 'worker', 'admin'));
router.use(locationLimiter);

// GET /api/location/geocode?q=...
router.get(
  '/geocode',
  asyncHandler(async (req, res) => {
    const result = await geocodeAddress(req.query.q);
    res.json(result);
  })
);

// GET /api/location/reverse?lat=...&lng=...
router.get(
  '/reverse',
  asyncHandler(async (req, res) => {
    const result = await reverseGeocode(req.query.lat, req.query.lng);
    res.json(result);
  })
);

// GET /api/location/route?fromLat=...&fromLng=...&toLat=...&toLng=...
router.get(
  '/route',
  asyncHandler(async (req, res) => {
    const result = await getRoadRoute({
      fromLat: req.query.fromLat,
      fromLng: req.query.fromLng,
      toLat: req.query.toLat,
      toLng: req.query.toLng,
    });
    res.json(result);
  })
);

export default router;
