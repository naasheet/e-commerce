# Design frame

Follow for every screen.

## PERSONALITY: "modern bazaar"
Warm, crafted and trustworthy. A light, calm marketplace with an Indian
identity, NOT an Amazon/Flipkart look-alike. Avoid: dark blue top bar, yellow
search button, yellow "Add to cart", filled green rating badges, dense
grey boxes. Character comes from cream surfaces, indigo + terracotta,
serif headings, crisp 4-10px corners, dashed dividers and one block-print band.

## TOKENS (client/src/styles/tokens.css - the ONLY place raw values live)
Colour
- --cream #FBF7F0 (page), --surface #FFFFFF (cards), --sand #F3ECE1 (chips)
- --ink #1E1B2E (text, Add to bag button), --muted #5E5A6B, --line #EADFCF
- --indigo #2B2F77 (brand, links, hero, search button)
- --terracotta #B4472A (Buy now, Pay, logo dot)
- --deal #A6361C on --clay-tint #F8E3DC (% off chips, deal panels)
- --marigold #E9A23B (small highlights only, never text on cream)
- --leaf #2F6B4F (in stock, delivery), --ochre #965A0E (only N left)
- --indigo-tint #ECEBF7 (selected, tiles), --focus #2E90FA (focus ring)

Type: Fraunces (serif, 500-700) for h1/h2, logo and hero; Inter for
everything else. Both self-hosted, latin subset, font-display: swap.
Scale 12/14/16/18/20/24/30/44. Prices: Inter 700, tabular-nums.

Space: 4px base - 4, 8, 12, 16, 24, 32, 48, 64.

Radius: 4 (chips, badges), 6 (buttons, inputs, icon buttons), 8 (cards,
panels), 10 (hero only). Full circles only for status dots and avatars.

Shadow: almost none; separate cards from the page by white on cream.

Motion: 150ms ease-out hover, 200ms drawers; transform/opacity only;
respect prefers-reduced-motion.

## SIGNATURE DETAILS
- Logo: "haat" in Fraunces with a terracotta full stop.
- A 6px block-print band (terracotta, marigold, indigo stripes made with
  repeating-linear-gradient) on top of the header and footer. No image files.
- Header is LIGHT: cream, centred search box with a department chip on the
  left and an indigo search button, square icon buttons, a dark "Bag" button.
- Product page: photo mosaic (one wide photo + two tiles, one of them "In the
  box") on the left; on the right one white panel split by dashed lines into
  title, price breakdown (coupon price, GST, delivery), colour rows with
  per-colour stock, a 3-step delivery timeline and the buttons. Below: "Why
  people pick it" big-number facts, "Complete the setup" bundle, specs + seller
  panel, "What buyers say" with per-topic scores, questions as an accordion.
- Product card: white card, image on a soft tinted tile (tint by category),
  round heart top-right, square dark "+" quick-add bottom-right, brand in
  small caps, rating as a marigold star + number (no green badge), % off as
  a clay chip.
- Categories as round tinted tiles with a serif initial.
- One primary dark button ("Add to bag") and one terracotta button
  ("Buy now" / "Pay"). Wording: bag, not cart; "Flash drops", not deals.

## COMPONENTS, PAGE PATTERNS, RULES
Components: Button, IconButton, Input, Select, Checkbox, Radio,
Switch, Badge, Pill, Price, Rating, Card, ProductCard, Skeleton, Dialog,
Drawer, BottomSheet, Tabs, Accordion, Toast, Breadcrumbs, Pagination,
EmptyState, ErrorState, QuantityStepper, Countdown, Stepper.

Follow the canvas screens (reference images in /reference) for Home, Listing,
Product, Bag, Checkout, Orders, Returns, Invoice, Seller centre, Admin and
Support layouts.
- No UI framework, animation library or carousel library.
- Visible focus, keyboard reachable, 44px touch targets.
- Images: width/height or aspect-ratio, alt text, lazy below the fold.
- Loading, empty and error states for every list.
- CSS under 40 KB gz, initial JS under 180 KB gz; 360px to 1440px wide.
