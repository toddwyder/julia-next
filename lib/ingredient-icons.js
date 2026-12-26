import { INGREDIENT_ICONS } from './ingredient-icons-list.js';

export { INGREDIENT_ICONS };
export const BASKET = '/apothecary/basket.png';

export const isIconId = id => typeof id === 'string' && Object.hasOwn(INGREDIENT_ICONS, id);

/** The picture for an ingredient: its own icon, or the basket when it has none. */
export const iconSrc = id => (isIconId(id) ? `/icons/${id}.webp` : BASKET);
