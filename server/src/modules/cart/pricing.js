// Pure: turns cart quantities plus current database rows into priced lines with warnings.
const LOW_STOCK = 5;

const warning = (code, message) => ({ code, message });

function priceLine({ productId, qty }, product, holds, loggedIn) {
  if (!product?.sellable) {
    return {
      productId, qty, title: product?.title ?? 'Unavailable product', slug: null, image: product?.image ?? null,
      unitPricePaise: 0, mrpPaise: 0, lineTotalPaise: 0, savingsPaise: 0, available: 0,
      flashSale: null, holdSecondsRemaining: null, purchasable: false,
      warnings: [warning('UNAVAILABLE', 'No longer available. Remove it to continue.')],
    };
  }

  const mine = holds.filter((h) => h.productId === productId);
  const held = mine.reduce((sum, h) => sum + h.qty, 0);
  const flashHold = mine.find((h) => h.saleId);
  // Units this user already holds are still available to them.
  const available = product.available + held;
  const warnings = [];
  let unitPricePaise = product.pricePaise;
  let flashSale = null;
  let purchasable = true;

  if (flashHold && flashHold.qty >= qty) {
    // A held price stands even if the sale has since ended.
    unitPricePaise = flashHold.salePricePaise;
    flashSale = { id: flashHold.saleId, salePricePaise: flashHold.salePricePaise, perUserLimit: flashHold.perUserLimit };
  } else if (product.saleId) {
    flashSale = { id: product.saleId, salePricePaise: product.salePricePaise, perUserLimit: product.perUserLimit };
    if (qty > product.perUserLimit) {
      purchasable = false;
      warnings.push(warning('FLASH_LIMIT', `Flash sale limit is ${product.perUserLimit} per customer.`));
    } else if (qty > product.saleRemaining) {
      purchasable = false;
      warnings.push(warning('FLASH_SOLD_OUT', 'Not enough flash sale units are free right now.'));
    } else {
      unitPricePaise = product.salePricePaise;
      warnings.push(
        warning('FLASH_NOT_HELD', loggedIn ? 'Flash price not reserved yet. It is reserved at checkout.' : 'Log in to reserve the flash price.'),
      );
    }
  }

  if (flashSale) flashSale.secondsRemaining = product.saleSecondsRemaining;

  if (available <= 0) {
    purchasable = false;
    warnings.push(warning('OUT_OF_STOCK', 'Out of stock.'));
  } else if (qty > available) {
    purchasable = false;
    warnings.push(warning('NOT_ENOUGH_STOCK', `Only ${available} available. Reduce the quantity.`));
  } else if (available <= LOW_STOCK) {
    warnings.push(warning('LOW_STOCK', `Only ${available} left.`));
  }

  return {
    productId, qty, title: product.title, slug: product.slug, image: product.image, storeName: product.storeName,
    unitPricePaise,
    mrpPaise: product.mrpPaise,
    lineTotalPaise: unitPricePaise * qty,
    savingsPaise: Math.max(0, product.mrpPaise - unitPricePaise) * qty,
    available,
    flashSale,
    holdSecondsRemaining: flashHold?.secondsRemaining ?? null,
    purchasable,
    warnings,
  };
}

export function priceCart(items, products, holds, { loggedIn }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const lines = items.map((item) => priceLine(item, byId.get(item.productId), holds, loggedIn));
  const buyable = lines.filter((l) => l.purchasable);
  const sum = (key) => buyable.reduce((total, line) => total + line[key], 0);
  return {
    items: lines,
    itemCount: lines.reduce((total, line) => total + line.qty, 0),
    subtotalPaise: sum('lineTotalPaise'),
    savingsPaise: sum('savingsPaise'),
  };
}
