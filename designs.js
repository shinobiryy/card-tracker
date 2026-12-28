// Card pictures to choose from. Each id is a file in designs/, and is saved with
// the card, so do not rename one. Add new files to FILES in sw.js too.
export const DESIGNS = {
  'bpi-amore-cashback': 'BPI Amore Cashback',
  'bpi-amore-platinum-cashback': 'BPI Amore Platinum Cashback',
  'bpi-gold-rewards': 'BPI Gold Rewards',
  'bpi-rewards-card': 'BPI Rewards Card',
  'eastwest-dolce-vita-titanium-mastercard': 'EastWest Dolce Vita Titanium Mastercard',
  'eastwest-gold-mastercard': 'EastWest Gold Mastercard',
  'eastwest-gold-visa': 'EastWest Gold Visa',
  'eastwest-jcb-gold': 'EastWest JCB Gold',
  'metrobank-rewards-plus-visa': 'Metrobank Rewards Plus Visa',
  'metrobank-travel-signature-visa': 'Metrobank Travel Signature Visa',
  'rcbc-flex-visa': 'RCBC Flex Visa',
  'rcbc-gold-mastercard': 'RCBC Gold Mastercard',
  'unionbank-rewards-visa-platinum': 'UnionBank Rewards Visa Platinum',
};
export const designFile = (id) => `designs/${id}.webp`;
