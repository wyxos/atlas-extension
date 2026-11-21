import { Ban, Heart, Laugh, ThumbsUp } from '@lucide/vue';

// Atlas Feed's reaction order and labels. The extension contract calls Ban "blacklist".
export const reactionOptions = Object.freeze([
  { icon: Heart, label: 'Favorite', type: 'love' },
  { icon: ThumbsUp, label: 'Like', type: 'like' },
  { icon: Ban, label: 'Ban', type: 'blacklist' },
  { icon: Laugh, label: 'Funny', type: 'funny' },
]);

export function reactionStatusLabel(type) {
  if (type === 'blacklist') return 'Blacklisted';
  return reactionOptions.find(option => option.type === type)?.label ?? 'Reaction';
}
