/**
 * Resolves a product image path for both Electron (desktop) and Web/Vite environments.
 * Includes Grocery Shop studio white-background presets and smart keyword/category matching.
 */

export interface ImagePreset {
  id: string
  name: string
  path: string
  keywords: string[]
  categories: string[]
  categoryKey: string
}

export const GROCERY_IMAGE_PRESETS: ImagePreset[] = [
  {
    id: 'rice_bag',
    name: 'Rice & Basmati',
    path: '/images/grocery/rice_bag.png',
    keywords: ['rice', 'samba', 'nadu', 'keeri', 'basmati', 'kakulu', 'red rice', 'white rice', 'suwandel', 'haal'],
    categories: ['Rice, Grains & Pulses', 'Rice & Grains'],
    categoryKey: 'grains'
  },
  {
    id: 'lentils_grains',
    name: 'Lentils, Dhal & Pulses',
    path: '/images/grocery/lentils_grains.png',
    keywords: ['dhal', 'dal', 'lentil', 'parippu', 'mysore', 'gram', 'chickpea', 'kadala', 'moong', 'mung', 'green gram', 'cowpea', 'kaupi', 'soy', 'soya meat', 'beans dry', 'oats', 'cereal', 'cornflakes'],
    categories: ['Rice, Grains & Pulses', 'Grains & Pulses'],
    categoryKey: 'grains'
  },
  {
    id: 'flour_sugar',
    name: 'Flour & Salt',
    path: '/images/grocery/flour_sugar.png',
    keywords: ['flour', 'atta', 'maida', 'kurakkan', 'wheat', 'piti', 'salt', 'lunu', 'semolina', 'rava', 'baking powder', 'yeast', 'cornflour'],
    categories: ['Rice, Grains & Pulses', 'Spices, Oil & Cooking'],
    categoryKey: 'cooking'
  },
  {
    id: 'sugar_pack',
    name: 'Sugar & Jaggery',
    path: '/images/grocery/sugar_pack.png',
    keywords: ['sugar', 'seeni', 'brown sugar', 'white sugar', 'jaggery', 'hakuru', 'caster', 'icing sugar'],
    categories: ['Rice, Grains & Pulses', 'Spices, Oil & Cooking'],
    categoryKey: 'cooking'
  },
  {
    id: 'cooking_oil',
    name: 'Cooking Oil & Coconut Oil',
    path: '/images/grocery/cooking_oil.png',
    keywords: ['oil', 'coconut oil', 'pol thel', 'vegetable oil', 'sunflower', 'palm oil', 'olive oil', 'sesame', 'gingelly'],
    categories: ['Spices, Oil & Cooking'],
    categoryKey: 'cooking'
  },
  {
    id: 'spices_masala',
    name: 'Spices, Noodles & Sauces',
    path: '/images/grocery/spices_masala.png',
    keywords: ['spice', 'masala', 'chilli', 'miris', 'turmeric', 'kaha', 'curry', 'thunapaha', 'pepper', 'gammiris', 'cumin', 'coriander', 'kottamalli', 'mustard', 'aba', 'cinnamon', 'kurundu', 'cardamom', 'clove', 'goraka', 'tamarind', 'siyambala', 'vinegar', 'sauce', 'ketchup', 'soya sauce', 'noodle', 'maggi', 'kottu', 'prima', 'pasta', 'macaroni', 'papadam', 'maldive fish', 'umbalakada', 'coconut milk', 'packet', 'soup', 'stock'],
    categories: ['Spices, Oil & Cooking'],
    categoryKey: 'cooking'
  },
  {
    id: 'milk_dairy',
    name: 'Milk & Milk Powder',
    path: '/images/grocery/milk_dairy.png',
    keywords: ['milk', 'kiri', 'anchor', 'ratthi', 'maliban milk', 'nespray', 'highland', 'pelwatte', 'kotmale', 'ambewela', 'condensed', 'milkmaid', 'ice cream'],
    categories: ['Dairy, Eggs & Chilled'],
    categoryKey: 'dairy'
  },
  {
    id: 'butter_cheese',
    name: 'Butter, Cheese & Yogurt',
    path: '/images/grocery/butter_cheese.png',
    keywords: ['butter', 'cheese', 'happy cow', 'kraft', 'paneer', 'margarine', 'astra', 'flora', 'yogurt', 'yoghurt', 'curd', 'meekiri', 'cream', 'ghee'],
    categories: ['Dairy, Eggs & Chilled'],
    categoryKey: 'dairy'
  },
  {
    id: 'eggs_tray',
    name: 'Eggs (White & Brown)',
    path: '/images/grocery/eggs_tray.png',
    keywords: ['egg', 'eggs', 'biththara', 'tray', 'farm egg', 'brown egg', 'white egg'],
    categories: ['Dairy, Eggs & Chilled'],
    categoryKey: 'dairy'
  },
  {
    id: 'fresh_vegetables',
    name: 'Tomatoes & Fresh Vegetables',
    path: '/images/grocery/fresh_vegetables.png',
    keywords: ['vegetable', 'veg', 'tomato', 'thakkali', 'brinjal', 'wambatu', 'okra', 'bandakka', 'pumpkin', 'wattakka', 'cucumber', 'pipinya', 'capsicum', 'green chilli', 'amu miris', 'curry leaves', 'karapincha', 'gotukola', 'mukunuwenna', 'kankun', 'spinach', 'coconut', 'pol', 'king coconut', 'thambili'],
    categories: ['Fresh Veg & Fruits'],
    categoryKey: 'produce'
  },
  {
    id: 'potatoes_onions',
    name: 'Potatoes, Onions & Garlic',
    path: '/images/grocery/potatoes_onions.png',
    keywords: ['potato', 'ala', 'onion', 'lunu', 'b onion', 'red onion', 'garlic', 'sudulunu', 'ginger', 'inguru'],
    categories: ['Fresh Veg & Fruits'],
    categoryKey: 'produce'
  },
  {
    id: 'carrots_veg',
    name: 'Carrots, Beans & Roots',
    path: '/images/grocery/carrots_veg.png',
    keywords: ['carrot', 'beetroot', 'radish', 'leeks', 'beans', 'bonchi', 'cabbage', 'gowa'],
    categories: ['Fresh Veg & Fruits'],
    categoryKey: 'produce'
  },
  {
    id: 'fresh_fruits',
    name: 'Apples & Fresh Fruits',
    path: '/images/grocery/fresh_fruits.png',
    keywords: ['fruit', 'apple', 'orange', 'dodam', 'grapes', 'midi', 'watermelon', 'komadu', 'woodapple', 'divul', 'avocado', 'guava', 'pera', 'lime', 'dehi', 'lemon', 'pomegranate', 'delum', 'passion'],
    categories: ['Fresh Veg & Fruits'],
    categoryKey: 'produce'
  },
  {
    id: 'bananas_fruit',
    name: 'Bananas & Tropical Fruits',
    path: '/images/grocery/bananas_fruit.png',
    keywords: ['banana', 'kehel', 'ambul', 'kolikuttu', 'plantain', 'mango', 'amba', 'papaya', 'papol', 'pineapple', 'annasi'],
    categories: ['Fresh Veg & Fruits'],
    categoryKey: 'produce'
  },
  {
    id: 'tea_coffee',
    name: 'Tea, Coffee & Malted Drinks',
    path: '/images/grocery/tea_coffee.png',
    keywords: ['tea', 'the', 'watawala', 'dilmah', 'lipton', 'zesta', 'laojee', 'kahata', 'green tea', 'coffee', 'nescafe', 'harischandra', 'milo', 'nestomalt', 'horlicks', 'viva', 'sustagen', 'cocoa'],
    categories: ['Beverages & Drinks'],
    categoryKey: 'beverages'
  },
  {
    id: 'soft_drinks_water',
    name: 'Water, Soft Drinks & Juices',
    path: '/images/grocery/soft_drinks_water.png',
    keywords: ['water', 'bottle', 'knuckles', 'aquafina', 'soda', 'cola', 'coca', 'coke', 'pepsi', 'sprite', '7up', 'fanta', 'elephant', 'egb', 'ginger beer', 'cream soda', 'necto', 'portello', 'kalyani', 'juice', 'smak', 'kist', 'md', 'sunquick', 'cordial', 'energy', 'red bull', 'sting'],
    categories: ['Beverages & Drinks'],
    categoryKey: 'beverages'
  },
  {
    id: 'chocolate_sweets',
    name: 'Chocolates & Sweets',
    path: '/images/grocery/chocolate_sweets.png',
    keywords: ['chocolate', 'choco', 'dairy milk', 'kandos', 'ritbury', 'revello', 'kitkat', 'snickers', 'mars', 'galaxy', 'ferrero', 'candy', 'toffee', 'sweet', 'lollipop', 'mint', 'halls', 'mentos', 'gum', 'jelly', 'pudding'],
    categories: ['Sweets & Chocolates'],
    categoryKey: 'sweets'
  },
  {
    id: 'biscuits_snacks',
    name: 'Biscuits, Chips & Snacks',
    path: '/images/grocery/biscuits_snacks.png',
    keywords: ['biscuit', 'cookie', 'cracker', 'marie', 'cream cracker', 'munchee', 'maliban', 'nice', 'lemon puff', 'tikiri', 'ginger nut', 'kome', 'wafer', 'waffer', 'chips', 'lays', 'pringles', 'tipi tip', 'cassava', 'bite', 'mixture', 'murukku', 'peanut', 'rata kaju', 'cashew', 'kaju', 'popcorn', 'snack'],
    categories: ['Biscuits & Snacks'],
    categoryKey: 'snacks'
  },
  {
    id: 'bread_bakery',
    name: 'Bread, Buns & Bakery',
    path: '/images/grocery/bread_bakery.png',
    keywords: ['bread', 'paan', 'roast', 'sandwich', 'bun', 'banis', 'jam bun', 'fish bun', 'cake', 'cupcake', 'brownie', 'pastry', 'roll', 'patis', 'samosa', 'croissant', 'donut', 'rusk', 'toast'],
    categories: ['Bakery & Breads'],
    categoryKey: 'bakery'
  },
  {
    id: 'meat_fish_frozen',
    name: 'Meat, Chicken & Frozen Foods',
    path: '/images/grocery/meat_fish_frozen.png',
    keywords: ['meat', 'chicken', 'kukulu', 'beef', 'mutton', 'pork', 'sausage', 'meatball', 'nugget', 'ham', 'bacon', 'frozen'],
    categories: ['Meat, Fish & Frozen'],
    categoryKey: 'frozen'
  },
  {
    id: 'fish_seafood',
    name: 'Fish, Dry Fish & Seafood',
    path: '/images/grocery/fish_seafood.png',
    keywords: ['fish', 'malu', 'tuna', 'salmon', 'canned fish', 'tin malu', 'sprats', 'halmasso', 'dry fish', 'karawala', 'prawn', 'isso', 'cuttlefish'],
    categories: ['Meat, Fish & Frozen'],
    categoryKey: 'frozen'
  },
  {
    id: 'personal_care',
    name: 'Personal Care & Health',
    path: '/images/grocery/personal_care.png',
    keywords: ['soap', 'saban', 'lux', 'lifebuoy', 'dettol', 'pears', 'velvet', 'kohmba', 'shampoo', 'sunsilk', 'clear', 'dove', 'head', 'conditioner', 'toothpaste', 'signal', 'colgate', 'closeup', 'sudantha', 'toothbrush', 'face wash', 'lotion', 'cream', 'powder', 'talc', 'deodorant', 'perfume', 'razor', 'shave', 'sanitary', 'whisper', 'eva', 'diaper', 'pampers', 'cotton', 'panadol', 'bandage', 'sanitizer', 'hand wash'],
    categories: ['Personal Care & Health'],
    categoryKey: 'personal'
  },
  {
    id: 'household_cleaning',
    name: 'Household & Cleaning',
    path: '/images/grocery/household_cleaning.png',
    keywords: ['detergent', 'washing', 'sunlight', 'rin', 'surf', 'ariel', 'diva', 'dishwash', 'vim', 'harpic', 'lizol', 'bleach', 'clorox', 'cleaner', 'floor', 'glass', 'tissue', 'serviette', 'toilet roll', 'paper towel', 'foil', 'cling film', 'garbage bag', 'sponge', 'scourer', 'broom', 'mop', 'brush', 'mosquito', 'coil', 'mortein', 'hit', 'air freshener'],
    categories: ['Household & Cleaning'],
    categoryKey: 'household'
  },
  {
    id: 'stationery_general',
    name: 'Stationery & General Items',
    path: '/images/grocery/stationery_general.png',
    keywords: ['book', 'exercise', 'cr book', 'pen', 'atlas', 'ten', 'pencil', 'eraser', 'ruler', 'marker', 'highlighter', 'glue', 'gum', 'tape', 'cello', 'scissor', 'file', 'envelope', 'paper', 'a4', 'battery', 'duracell', 'eveready', 'candle', 'itipandam', 'match', 'ginipetti', 'lighter', 'bulb', 'led', 'umbrella', 'bag', 'polythene', 'honey'],
    categories: ['Stationery & General'],
    categoryKey: 'general'
  }
]

// Exported under both names for full compatibility
export const BAKERY_IMAGE_PRESETS: ImagePreset[] = GROCERY_IMAGE_PRESETS

export const CATEGORY_IMAGE_MAP: Record<string, string> = {
  // Exact 12 Grocery Shop categories
  'Rice, Grains & Pulses': '/images/grocery/rice_bag.png',
  'Spices, Oil & Cooking': '/images/grocery/spices_masala.png',
  'Dairy, Eggs & Chilled': '/images/grocery/milk_dairy.png',
  'Fresh Veg & Fruits': '/images/grocery/fresh_vegetables.png',
  'Beverages & Drinks': '/images/grocery/soft_drinks_water.png',
  'Sweets & Chocolates': '/images/grocery/chocolate_sweets.png',
  'Biscuits & Snacks': '/images/grocery/biscuits_snacks.png',
  'Bakery & Breads': '/images/grocery/bread_bakery.png',
  'Meat, Fish & Frozen': '/images/grocery/meat_fish_frozen.png',
  'Personal Care & Health': '/images/grocery/personal_care.png',
  'Household & Cleaning': '/images/grocery/household_cleaning.png',
  'Stationery & General': '/images/grocery/stationery_general.png',
  // Common category aliases
  'Rice & Grains': '/images/grocery/rice_bag.png',
  'Grains & Pulses': '/images/grocery/lentils_grains.png',
  'Spices & Cooking': '/images/grocery/spices_masala.png',
  'Dairy & Eggs': '/images/grocery/milk_dairy.png',
  'Fruits & Vegetables': '/images/grocery/fresh_vegetables.png',
  'Beverages': '/images/grocery/soft_drinks_water.png',
  'Snacks & Biscuits': '/images/grocery/biscuits_snacks.png',
  'Bakery': '/images/grocery/bread_bakery.png',
  'Frozen Foods': '/images/grocery/meat_fish_frozen.png',
  'Personal Care': '/images/grocery/personal_care.png',
  'Household': '/images/grocery/household_cleaning.png',
  'General': '/images/grocery/stationery_general.png'
}

/**
 * Matches a grocery item name and optional category to the best white-background preset image.
 */
export function getAutoMatchedProductImage(productName?: string, categoryName?: string): string {
  const nameLower = (productName || '').toLowerCase().trim()
  const catLower = (categoryName || '').toLowerCase().trim()

  // 1. Direct keyword scoring on product name (prefer longer/more specific keyword matches)
  if (nameLower) {
    let bestPreset: ImagePreset | null = null
    let bestScore = 0

    for (const preset of GROCERY_IMAGE_PRESETS) {
      for (const kw of preset.keywords) {
        if (nameLower.includes(kw)) {
          const score = kw.length + (nameLower === kw ? 10 : 0)
          if (score > bestScore) {
            bestScore = score
            bestPreset = preset
          }
        }
      }
    }

    if (bestPreset) {
      return bestPreset.path
    }
  }

  // 2. Exact or partial category match
  if (categoryName && CATEGORY_IMAGE_MAP[categoryName]) {
    return CATEGORY_IMAGE_MAP[categoryName]
  }
  if (catLower) {
    for (const [cat, imgPath] of Object.entries(CATEGORY_IMAGE_MAP)) {
      if (catLower.includes(cat.toLowerCase()) || cat.toLowerCase().includes(catLower)) {
        return imgPath
      }
    }
  }

  // 3. Clean white-background grocery fallback
  return '/images/grocery/stationery_general.png'
}

/**
 * Gets the displayable image URL for a product.
 * Falls back to auto-matching if image_path is empty or invalid.
 */
export function getProductImageSrc(path?: string, productName?: string, categoryName?: string): string | undefined {
  let targetPath = path?.trim()

  if (!targetPath) {
    if (productName || categoryName) {
      targetPath = getAutoMatchedProductImage(productName, categoryName)
    } else {
      return undefined
    }
  }

  // Upgrade any previously stored grocery .svg preset path to the real .png photo
  if (/(?:^|\/)images\/grocery\/.*\.svg$/i.test(targetPath)) {
    targetPath = targetPath.replace(/\.svg$/i, '.png')
  }

  // Remote URLs or Data URIs
  if (targetPath.startsWith('http://') || targetPath.startsWith('https://') || targetPath.startsWith('data:')) {
    return targetPath
  }

  // Already prefixed with custom protocol
  if (targetPath.startsWith('app-images://')) {
    return targetPath
  }

  // Clean leading slashes
  const cleanPath = targetPath.replace(/^\/+/, '')

  // Running inside Electron desktop environment
  if (typeof window !== 'undefined' && (window as any).electronAPI) {
    return `app-images:///${cleanPath}`
  }

  // Check localStorage cache for browser environment
  if (typeof window !== 'undefined' && window.localStorage) {
    const cached = localStorage.getItem(`pos_img_${cleanPath}`)
    if (cached) {
      return cached
    }
  }

  // Running inside browser / Vite dev server
  if (cleanPath.startsWith('images/')) {
    return `/${cleanPath}`
  }
  return `/images/${cleanPath}`
}
