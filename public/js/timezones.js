// Two-part Country -> Governorate/City/Province -> IANA Timezone registry

export const TIMEZONE_COUNTRIES = [
  {
    code: 'EG',
    name: 'مصر',
    regionLabel: 'المحافظة / المدينة',
    cities: [
      { name: 'القاهرة', timezone: 'Africa/Cairo' },
      { name: 'الجيزة', timezone: 'Africa/Cairo' },
      { name: 'الإسكندرية', timezone: 'Africa/Cairo' },
      { name: 'المنصورة / الدقهلية', timezone: 'Africa/Cairo' },
      { name: 'طنطا / الغربية', timezone: 'Africa/Cairo' },
      { name: 'أسيوط', timezone: 'Africa/Cairo' },
      { name: 'الشرقية / الزقازيق', timezone: 'Africa/Cairo' },
      { name: 'بورسعيد / الإسماعيلية / السويس', timezone: 'Africa/Cairo' },
      { name: 'الأقصر / أسوان', timezone: 'Africa/Cairo' },
    ],
  },
  {
    code: 'SA',
    name: 'المملكة العربية السعودية',
    regionLabel: 'المنطقة / المدينة',
    cities: [
      { name: 'الرياض', timezone: 'Asia/Riyadh' },
      { name: 'جدة / مكة المكرمة', timezone: 'Asia/Riyadh' },
      { name: 'الدمام / الخبر', timezone: 'Asia/Riyadh' },
      { name: 'المدينة المنورة', timezone: 'Asia/Riyadh' },
    ],
  },
  {
    code: 'AE',
    name: 'الإمارات العربية المتحدة',
    regionLabel: 'الإمارة',
    cities: [
      { name: 'دبي', timezone: 'Asia/Dubai' },
      { name: 'أبوظبي', timezone: 'Asia/Dubai' },
      { name: 'الشارقة / عجمان', timezone: 'Asia/Dubai' },
    ],
  },
  {
    code: 'KW',
    name: 'الكويت',
    regionLabel: 'المحافظة',
    cities: [{ name: 'مدينة الكويت', timezone: 'Asia/Kuwait' }],
  },
  {
    code: 'QA',
    name: 'قطر',
    regionLabel: 'المدينة',
    cities: [{ name: 'الدوحة', timezone: 'Asia/Qatar' }],
  },
  {
    code: 'BH',
    name: 'البحرين',
    regionLabel: 'المدينة',
    cities: [{ name: 'المنامة', timezone: 'Asia/Bahrain' }],
  },
  {
    code: 'OM',
    name: 'سلطنة عُمان',
    regionLabel: 'المحافظة',
    cities: [{ name: 'مسقط', timezone: 'Asia/Muscat' }],
  },
  {
    code: 'JO',
    name: 'الأردن',
    regionLabel: 'المحافظة',
    cities: [{ name: 'عمّان', timezone: 'Asia/Amman' }],
  },
  {
    code: 'LB',
    name: 'لبنان',
    regionLabel: 'المدينة',
    cities: [{ name: 'بيروت', timezone: 'Asia/Beirut' }],
  },
  {
    code: 'IQ',
    name: 'العراق',
    regionLabel: 'المحافظة',
    cities: [{ name: 'بغداد', timezone: 'Asia/Baghdad' }],
  },
  {
    code: 'PS',
    name: 'فلسطين',
    regionLabel: 'المدينة',
    cities: [
      { name: 'القدس / رام الله', timezone: 'Asia/Jerusalem' },
      { name: 'غزة', timezone: 'Asia/Gaza' },
    ],
  },
  {
    code: 'MA',
    name: 'المغرب',
    regionLabel: 'المدينة',
    cities: [{ name: 'الدار البيضاء / الرباط', timezone: 'Africa/Casablanca' }],
  },
  {
    code: 'DZ',
    name: 'الجزائر',
    regionLabel: 'الولاية',
    cities: [{ name: 'الجزائر العاصمة', timezone: 'Africa/Algiers' }],
  },
  {
    code: 'TN',
    name: 'تونس',
    regionLabel: 'الولاية',
    cities: [{ name: 'تونس العاصمة', timezone: 'Africa/Tunis' }],
  },
  {
    code: 'LY',
    name: 'ليبيا',
    regionLabel: 'المدينة',
    cities: [{ name: 'طرابلس / بنغازي', timezone: 'Africa/Tripoli' }],
  },
  {
    code: 'SD',
    name: 'السودان',
    regionLabel: 'الولاية',
    cities: [{ name: 'الخرطوم', timezone: 'Africa/Khartoum' }],
  },
  {
    code: 'TR',
    name: 'تركيا',
    regionLabel: 'المدينة',
    cities: [{ name: 'إسطنبول / أنقرة', timezone: 'Europe/Istanbul' }],
  },
  {
    code: 'GB',
    name: 'المملكة المتحدة',
    regionLabel: 'المدينة',
    cities: [{ name: 'لندن', timezone: 'Europe/London' }],
  },
  {
    code: 'DE',
    name: 'ألمانيا',
    regionLabel: 'المدينة',
    cities: [{ name: 'برلين / ميونخ', timezone: 'Europe/Berlin' }],
  },
  {
    code: 'ES',
    name: 'إسبانيا',
    regionLabel: 'المنطقة',
    cities: [
      { name: 'مدريد / برشلونة', timezone: 'Europe/Madrid' },
      { name: 'جزر الكناري', timezone: 'Atlantic/Canary' },
    ],
  },
  {
    code: 'US',
    name: 'الولايات المتحدة',
    regionLabel: 'الولاية / المنطقة الزمنية',
    cities: [
      { name: 'نيويورك / واشنطن (الشرق)', timezone: 'America/New_York' },
      { name: 'شيكاغو / تكساس (الوسط)', timezone: 'America/Chicago' },
      { name: 'دنفر (الجبال)', timezone: 'America/Denver' },
      { name: 'لوس أنجلوس / سان فرانسيسكو (الغرب)', timezone: 'America/Los_Angeles' },
      { name: 'ألاسكا', timezone: 'America/Anchorage' },
      { name: 'هونولولو / هاواي', timezone: 'Pacific/Honolulu' },
    ],
  },
  {
    code: 'CA',
    name: 'كندا',
    regionLabel: 'المقاطعة',
    cities: [
      { name: 'تورنتو / أوتاوا (أونتاريو)', timezone: 'America/Toronto' },
      { name: 'فانكوفر (كولومبيا البريطانية)', timezone: 'America/Vancouver' },
      { name: 'كالغاري (ألبرتا)', timezone: 'America/Edmonton' },
      { name: 'هاليفاكس (الأطلسي)', timezone: 'America/Halifax' },
    ],
  },
  {
    code: 'AU',
    name: 'أستراليا',
    regionLabel: 'الولاية',
    cities: [
      { name: 'سيدني / ملبورن', timezone: 'Australia/Sydney' },
      { name: 'بريزبن', timezone: 'Australia/Brisbane' },
      { name: 'أديلايد', timezone: 'Australia/Adelaide' },
      { name: 'بيرث', timezone: 'Australia/Perth' },
    ],
  },
  {
    code: 'ID',
    name: 'إندونيسيا',
    regionLabel: 'المنطقة',
    cities: [
      { name: 'جاكرتا (الغرب)', timezone: 'Asia/Jakarta' },
      { name: 'بالي / ماكاسار (الوسط)', timezone: 'Asia/Makassar' },
      { name: 'بابوا (الشرق)', timezone: 'Asia/Jayapura' },
    ],
  },
  {
    code: 'BR',
    name: 'البرازيل',
    regionLabel: 'الولاية',
    cities: [
      { name: 'ساو باولو / ريو دي جانيرو', timezone: 'America/Sao_Paulo' },
      { name: 'ماناوس (الأمازون)', timezone: 'America/Manaus' },
    ],
  },
  {
    code: 'RU',
    name: 'روسيا',
    regionLabel: 'المدينة',
    cities: [
      { name: 'موسكو / سانت بطرسبرغ', timezone: 'Europe/Moscow' },
      { name: 'يكاترينبورغ', timezone: 'Asia/Yekaterinburg' },
      { name: 'فلاديفوستوك', timezone: 'Asia/Vladivostok' },
    ],
  },
];

export function formatClockInTimezone(timezone = 'Africa/Cairo', date = new Date()) {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('ar-EG', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(date);
  }
}
