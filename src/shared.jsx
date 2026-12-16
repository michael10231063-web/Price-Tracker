import React, { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { formatPrice, discountText } from './tracker.js';

export function ProductImage({ listing, className = '', eager = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [listing.image]);
  return (
    <span className={'product-image ' + className}>
      {listing.image && !failed ? (
        <img
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          src={listing.image}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package size={26} />
      )}
    </span>
  );
}

export function DiscountBadge({ discount, currency }) {
  if (!discount) return null;
  return (
    <span
      className="discount-badge"
      title={
        discount.originalAmount != null
          ? 'Reference price ' + formatPrice(discount.originalAmount, currency)
          : undefined
      }
    >
      {discountText(discount)}
    </span>
  );
}

export function plot(points, width, height, pad) {
  if (!points.length) return [];
  const amounts = points.map((point) => point.amount);
  const min = Math.min(...amounts);
  const span = Math.max(...amounts) - min;
  const duration = points.at(-1).at - points[0].at;
  return points.map((point) => ({
    ...point,
    x: duration ? pad + ((point.at - points[0].at) / duration) * (width - pad * 2) : width / 2,
    y: span ? height - pad - ((point.amount - min) / span) * (height - pad * 2) : height / 2,
  }));
}
