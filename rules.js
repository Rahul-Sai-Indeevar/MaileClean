/**
 * Email Clean — Classification Rules (Phase 2)
 *
 * Rule-based email classifier. Each rule has:
 *  - id: unique rule identifier
 *  - name: human-readable category name
 *  - match: function(email) => boolean
 *  - confidence: 0-1, how confident we are in this classification
 *
 * Rules are evaluated in order. The first matching rule wins.
 */

export const DEFAULT_RULES = [
  {
    id: 'receipts',
    name: 'Receipts & Invoices',
    confidence: 0.85,
    match: (email) => {
      const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
      const receiptKeywords = [
        'invoice', 'receipt', 'order confirmation', 'payment received',
        'your order', 'transaction', 'billing', 'payment method',
        'order #', 'order number', 'tax invoice', 'purchase receipt'
      ];
      return receiptKeywords.some((k) => text.includes(k));
    },
  },
  {
    id: 'shipping',
    name: 'Shipping & Delivery',
    confidence: 0.85,
    match: (email) => {
      const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
      const shipKeywords = [
        'tracking', 'shipment', 'delivered', 'out for delivery',
        'package', 'shipping confirmation', 'on its way',
        'arriving today', 'delivery update', 'track your order'
      ];
      return shipKeywords.some((k) => text.includes(k));
    },
  },
  {
    id: 'newsletters',
    name: 'Newsletters & Promotions',
    confidence: 0.75,
    match: (email) => {
      const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
      const promoKeywords = [
        'unsubscribe', 'newsletter', 'weekly', 'digest', 'sale',
        'discount', 'promo', 'offer', 'deal', 'coupon',
        'limited time', 'shop now', 'black friday', 'cyber monday'
      ];
      return promoKeywords.some((k) => text.includes(k));
    },
  },
  {
    id: 'social',
    name: 'Social & Networking',
    confidence: 0.7,
    match: (email) => {
      const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
      const socialKeywords = [
        'linkedin', 'twitter', 'facebook', 'instagram', 'connection request',
        'mentioned you', 'tagged you', 'comment on your post',
        'new follower', 'invitation to connect'
      ];
      return socialKeywords.some((k) => text.includes(k));
    },
  },
  {
    id: 'updates',
    name: 'Account & Security Updates',
    confidence: 0.8,
    match: (email) => {
      const text = (email.subject + ' ' + email.sender + ' ' + email.snippet).toLowerCase();
      const updateKeywords = [
        'password reset', 'security alert', 'sign-in', 'login attempt',
        'account verification', 'verify your email', 'two-factor',
        'new device', 'security code', 'account activity'
      ];
      return updateKeywords.some((k) => text.includes(k));
    },
  },
  {
    id: 'stale',
    name: 'Stale / Old Unread',
    confidence: 0.6,
    match: (email) => {
      const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
      return email.unread && email.date && email.date < thirtyDaysAgo;
    },
  },
];

/**
 * Classify a single email against the rules.
 * Returns { categoryId, categoryName, confidence, ruleId } or null if no match.
 */
export function classify(email, rules = DEFAULT_RULES) {
  for (const rule of rules) {
    if (rule.match(email)) {
      return {
        categoryId: rule.id,
        categoryName: rule.name,
        confidence: rule.confidence,
        ruleId: rule.id,
      };
    }
  }
  return null;
}

export default { DEFAULT_RULES, classify };
