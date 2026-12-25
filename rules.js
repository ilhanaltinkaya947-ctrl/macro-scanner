// Default ingredient rules: evidence-informed, not absolute. The dermatology/nutrition
// literature on diet and acne is still evolving — these are the ingredients with the
// most consistent published association, not guaranteed triggers for any one person.
// Users can disable/add to these in Settings; custom rules merge with (and can override) these.
//
// Terms include Russian and Kazakh synonyms sourced from Open Food Facts' public ingredient,
// additive and nutrient taxonomies (openfoodfacts-server/taxonomies), since labels sold in
// Kazakhstan are required to carry Russian ingredient text and Kazakh is common too.

const DEFAULT_FLAG_RULES = [
  {
    id: 'dairy-whey',
    label: 'Dairy / whey',
    severity: 'flag',
    terms: [
      'milk powder', 'skim milk', 'whey', 'whey protein', 'casein', 'milk solids', 'buttermilk powder', 'lactose', 'milk proteins',
      'сыворотка', 'молочная сыворотка', 'сухое молоко', 'молоко сухое', 'сухие молочные продукты',
      'обезжиренное молоко', 'молоко обезжиренное', 'казеин', 'лактоза', 'сахар молочный пищевой'
    ],
    reason: 'Dairy and whey raise insulin and IGF-1 — the most consistently studied dietary acne trigger.'
  },
  {
    id: 'high-gi-sweetener',
    label: 'High-glycemic sweetener',
    severity: 'flag',
    terms: [
      'glucose syrup', 'high fructose corn syrup', 'dextrose', 'maltodextrin', 'invert sugar', 'corn syrup', 'glucose-fructose syrup', 'fructose-glucose syrup',
      'сироп глюкозы', 'глюкозный сироп', 'патока крахмальная', 'сироп глюкозный', 'декстроза', 'мальтодекстрин', 'патока', 'кукурузный сироп'
    ],
    reason: 'Fast-absorbing sugars spike insulin/IGF-1, linked to more sebum production and breakouts.'
  },
  {
    id: 'added-sugar',
    label: 'Added sugar',
    severity: 'caution',
    terms: [
      'sugar', 'cane sugar', 'fructose', 'agave syrup', 'brown sugar', 'honey',
      'сахар', 'сахар песок', 'сахара', 'тростниковый сахар', 'фруктоза', 'мед', 'мёд', 'мёд натуральный', 'мед натуральный',
      'сироп агавы', 'сироп из агавы', 'коричневый сахар', 'қант', 'ара балы'
    ],
    reason: 'Adds to glycemic load, especially when combined with refined carbs or dairy.'
  },
  {
    id: 'iodine',
    label: 'Iodine-rich additive',
    severity: 'caution',
    terms: [
      'iodized salt', 'kelp', 'seaweed extract', 'carrageenan',
      'йодированная поваренная соль', 'соль йодированная', 'морские водоросли', 'теңіз балдырлары',
      'каррагинан', 'е407', 'ирландский мох', 'карраген'
    ],
    reason: 'Excess iodine has been linked in case reports to acne flares (acne iodica).'
  },
  {
    id: 'refined-oil',
    label: 'Refined / hydrogenated fat',
    severity: 'caution',
    terms: [
      'hydrogenated vegetable oil', 'partially hydrogenated', 'palm oil', 'soybean oil',
      'пальмовое масло', 'пальмовое масло и жир', 'соевое масло', 'масло соевое', 'масло растительное соевое'
    ],
    reason: 'Pro-inflammatory fats that may worsen inflammatory skin conditions.'
  }
];

const GOOD_MICRO_RULES = [
  { id: 'zinc', label: 'Zinc', terms: ['zinc', 'цинк', 'мырыш'], reason: 'Supports skin healing and sebum regulation.' },
  { id: 'vitamin-a', label: 'Vitamin A', terms: ['vitamin a', 'retinol', 'beta-carotene', 'витамин а'], reason: 'Supports skin cell turnover.' },
  { id: 'vitamin-e', label: 'Vitamin E', terms: ['vitamin e', 'tocopherol', 'витамин e', 'витамин е', 'токоферол', 'е дәрумені'], reason: 'Antioxidant that supports skin repair.' },
  { id: 'omega-3', label: 'Omega-3', terms: ['omega-3', 'epa', 'dha', 'fish oil', 'flaxseed oil', 'рыбий жир', 'балық майы'], reason: 'Anti-inflammatory fatty acids.' },
  { id: 'selenium', label: 'Selenium', terms: ['selenium', 'селен'], reason: 'Antioxidant mineral linked to skin health.' }
];

// Nutrient keys as stored per-100g (in grams) by Open Food Facts, with the unit/scale
// used to display them sensibly.
const MICRO_DISPLAY = [
  { key: 'calcium_100g', label: 'Calcium', unit: 'mg', mult: 1000 },
  { key: 'iron_100g', label: 'Iron', unit: 'mg', mult: 1000 },
  { key: 'magnesium_100g', label: 'Magnesium', unit: 'mg', mult: 1000 },
  { key: 'zinc_100g', label: 'Zinc', unit: 'mg', mult: 1000 },
  { key: 'potassium_100g', label: 'Potassium', unit: 'mg', mult: 1000 },
  { key: 'phosphorus_100g', label: 'Phosphorus', unit: 'mg', mult: 1000 },
  { key: 'vitamin-a_100g', label: 'Vitamin A', unit: 'µg', mult: 1000000 },
  { key: 'vitamin-c_100g', label: 'Vitamin C', unit: 'mg', mult: 1000 },
  { key: 'vitamin-d_100g', label: 'Vitamin D', unit: 'µg', mult: 1000000 },
  { key: 'vitamin-e_100g', label: 'Vitamin E', unit: 'mg', mult: 1000 },
  { key: 'vitamin-b12_100g', label: 'Vitamin B12', unit: 'µg', mult: 1000000 },
  { key: 'selenium_100g', label: 'Selenium', unit: 'µg', mult: 1000000 }
];
