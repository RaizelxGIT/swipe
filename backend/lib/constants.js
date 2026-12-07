const CATEGORIES = [
  { id: 'night-party', label: 'Night party' },
  { id: 'pool-party', label: 'Pool party' },
  { id: 'traditional-ceremony', label: 'Traditional ceremony' },
  { id: 'wedding', label: 'Wedding & owambe' },
  { id: 'concert', label: 'Concert & live music' },
  { id: 'festival', label: 'Festival' },
  { id: 'comedy', label: 'Comedy show' },
  { id: 'networking', label: 'Tech & networking' },
  { id: 'workshop', label: 'Workshop & class' },
  { id: 'food-drink', label: 'Food & drink' },
  { id: 'sports', label: 'Sports & fitness' },
  { id: 'faith', label: 'Faith & community' },
  { id: 'arts', label: 'Arts & culture' },
  { id: 'fashion', label: 'Fashion & beauty' },
  { id: 'charity', label: 'Charity & fundraiser' },
  { id: 'other', label: 'Other' }
];
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.id));
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(c => [c.id, c.label]));
const CITIES = ['Lagos', 'Abuja', 'Port Harcourt', 'Ibadan', 'Kano', 'Benin City', 'Enugu', 'Abeokuta', 'Owerri', 'Calabar', 'Uyo', 'Warri', 'Asaba', 'Jos', 'Kaduna', 'Ilorin', 'Akure', 'Awka', 'Online'];
const LAGOS_OFFSET = '+01:00'; // Nigeria has no daylight saving
const LAGOS_MS = 3600000;
module.exports = { CATEGORIES, CATEGORY_IDS, CATEGORY_LABEL, CITIES, LAGOS_OFFSET, LAGOS_MS };
