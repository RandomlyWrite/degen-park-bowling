/* data.js - riders, perks, the degen shop, dares, special challenges and the trash talk. */
(function (root) {
  'use strict';

  // Perk classes carry over from Degen Park Lanes, retuned for the mountain.
  const PERKS = {
    heavy:   { name: 'Heavy Bag',    text: 'Higher top speed, slower flips',        stats: { topSpeed: 1.08, spin: 0.92 } },
    hook:    { name: 'Natural Hook', text: 'Flips faster',                          stats: { spin: 1.12 } },
    steady:  { name: 'Steady Hands', text: 'Lands a sloppier angle',                stats: { landTol: 1.18 } },
    magnet:  { name: 'Pin Magnet',   text: 'Grabs chips from further away',         stats: { coinRadius: 1.45 } },
    hustler: { name: 'Side Hustler', text: 'Every chip counts for 1.15',            stats: { chipMult: 1.15 } },
    wobbly:  { name: 'Wobbly Wrist', text: 'Jumps higher, lands tighter',           stats: { jump: 1.1, landTol: 0.9 } },
    sniper:  { name: 'Sniper',       text: 'Clean landings are easier to hit',      stats: { cleanTol: 1.6 } },
    chaos:   { name: 'Chaos Agent',  text: 'A random perk every run',               stats: {} },
  };
  // [slug, name, perk, price] - price 0 means free from the start
  const RIDERS = [
    ['kham', 'Kham', 'hook', 0], ['dicey', 'Dicey', 'hustler', 0], ['starr', 'Starr', 'hook', 0], ['jessica', 'Jessica', 'hook', 0],
    ['kyro', 'Kyro', 'heavy', 0], ['corn', 'Corn', 'magnet', 0], ['lazerpussy', 'Lazerpussy', 'sniper', 0], ['esi', 'Esi', 'chaos', 0],
    ['vibe', 'Vibe', 'wobbly', 250], ['fruitblood', 'Fruitblood', 'steady', 250], ['bender', 'Bender', 'heavy', 300], ['cscore', 'Cscore', 'hustler', 300],
    ['cam', 'Cam', 'magnet', 300], ['ren', 'Ren', 'sniper', 350], ['cait', 'Cait', 'chaos', 350], ['bandi', 'Bandi', 'hook', 350],
    ['michelle', 'Michelle', 'steady', 400], ['loveme', 'Loveme', 'wobbly', 400], ['klopp', 'Klopp', 'heavy', 400], ['cryptodiva', 'Cryptodiva', 'hustler', 450],
    ['martin', 'Martin', 'magnet', 450], ['rivermama', 'Rivermama', 'sniper', 450], ['runutz', 'Runutz', 'chaos', 500], ['jhonny', 'Jhonny', 'hook', 500],
    ['mopp', 'Mopp', 'steady', 500], ['brad', 'Brad', 'wobbly', 550], ['spitfire', 'Spitfire', 'heavy', 550], ['sunny', 'Sunny', 'hustler', 600],
    ['hazey', 'Hazey', 'magnet', 600], ['clariza', 'Clariza', 'sniper', 650], ['sin', 'Sin', 'chaos', 650], ['ayebae', 'Ayebae', 'steady', 700],
    ['luckylady', 'Luckylady', 'wobbly', 700], ['alex', 'Alex', 'heavy', 750], ['lokusjay', 'Lokusjay', 'hustler', 800], ['adam', 'Adam', 'magnet', 800],
    ['sib', 'Sib', 'wobbly', 900], ['nasty', 'Nasty', 'chaos', 1000],
  ].map(([slug, name, perk, price]) => ({ slug, name, perk, price }));

  // Boards: base paper colour, edge neon, and a printed pattern the renderer knows how to cut.
  const BOARDS = [
    { id: 'cardboard', name: 'Cardboard Box Lid', price: 0, base: '#b08a5a', edge: '#ffd27a', print: 'tape' },
    { id: 'rug', name: 'The Rug', price: 150, base: '#6b1f3a', edge: '#ff4fa3', print: 'fringe' },
    { id: 'goldcard', name: 'Gold Card', price: 400, base: '#c9a227', edge: '#fff2a6', print: 'chip' },
    { id: 'burner', name: 'Burner Phone', price: 300, base: '#202326', edge: '#39ff88', print: 'screen' },
    { id: 'slot', name: 'Slot Reel', price: 500, base: '#d9d2c3', edge: '#ff3b3b', print: 'sevens' },
    { id: 'chip', name: 'Casino Chip', price: 650, base: '#1d4ed8', edge: '#7cc4ff', print: 'stripes' },
    { id: 'pinkslip', name: 'Pink Slip', price: 800, base: '#f3a6c8', edge: '#ffffff', print: 'lines' },
    { id: 'margin', name: 'Margin Call', price: 1200, base: '#0b0b0d', edge: '#ff2a2a', print: 'redline' },
  ];
  const TRAILS = [
    { id: 'none', name: 'No trail', price: 0, colors: [] },
    { id: 'neonpink', name: 'Neon Pink Tape', price: 200, colors: ['#ff4fa3', '#ff9bd0'] },
    { id: 'money', name: 'Paper Money', price: 450, colors: ['#3f8f4a', '#8fd18b'] },
    { id: 'toxic', name: 'Toxic Green', price: 350, colors: ['#39ff88', '#b6ff3b'] },
    { id: 'dice', name: 'Loaded Dice', price: 600, colors: ['#f4f1ea', '#e23b3b'] },
    { id: 'redline', name: 'Liquidation Red', price: 900, colors: ['#ff2a2a', '#ff8a3b'] },
  ];
  // Upgrades: five levels each, price per level
  const UPGRADES = [
    { id: 'magnet', name: 'Whale Magnet', text: 'Pulls chips to you. Each level adds 3 seconds.', prices: [120, 260, 480, 800, 1300] },
    { id: 'suit', name: 'Flight Suit', text: 'Glide for longer. Each level adds 2 seconds.', prices: [150, 320, 560, 900, 1500] },
    { id: 'double', name: 'Double Up', text: 'Chips count twice. Each level adds 3 seconds.', prices: [140, 300, 520, 850, 1400] },
    { id: 'charm', name: 'Lucky Charm Odds', text: 'More charms on the mountain. Each level adds 20%.', prices: [200, 420, 700, 1100, 1700] },
  ];
  // Consumables: bought now, used on your next run
  const CONSUMABLES = [
    { id: 'charm', name: 'Rabbit\'s Foot', text: 'Start the run holding a lucky charm. Eats one crash.', price: 120 },
    { id: 'headstart', name: 'Hopium Headstart', text: 'Start in the flight suit at full speed.', price: 200 },
    { id: 'insurance', name: 'Insurance Policy', text: 'One revive. The premium is non-refundable.', price: 300 },
  ];

  // Dares: three are open at a time. Finishing all three raises your degen level.
  // kind: what the run summary is checked against; n: the target; once: true means a single run
  const DARES = [
    ['Ride 500 m in one run', 'dist', 500], ['Grab 50 chips in one run', 'chips', 50], ['Land a backflip', 'flips', 1],
    ['Grind a wire', 'grind', 3], ['Wall-slide 10 m in one run', 'wall', 10], ['Land 3 clean landings in one run', 'cleans', 3],
    ['Ride 1,000 m in one run', 'dist', 1000], ['Land 5 backflips in one run', 'flips', 5], ['Grab a power-up', 'items', 1],
    ['Fly the flight suit 100 m', 'suit', 100], ['Hit a 4x combo', 'maxCombo', 4], ['Land a double backflip', 'maxFlips', 2],
    ['Score 5,000 in one run', 'score', 5000], ['Grind 40 m in one run', 'grind', 40], ['Grab 150 chips in one run', 'chips', 150],
    ['Hop off 2 rocks in one run', 'hops', 2], ['Ride 2,000 m in one run', 'dist', 2000], ['Wall-slide 60 m in one run', 'wall', 60],
    ['Pull a loop in the flight suit', 'loops', 1], ['Hit a 7x combo', 'maxCombo', 7], ['Land 12 backflips in one run', 'flips', 12],
    ['Score 20,000 in one run', 'score', 20000], ['Land a triple backflip', 'maxFlips', 3], ['Ride 3,500 m in one run', 'dist', 3500],
    ['Grab 400 chips in one run', 'chips', 400], ['Score 60,000 in one run', 'score', 60000], ['Land a quad backflip', 'maxFlips', 4],
  ].map(([text, kind, n], i) => ({ id: 'd' + i, text, kind, n, reward: 40 + Math.round(i * 14 / 5) * 5 }));

  // Special challenges: each is a run with its own rules and one goal. First clear pays the prize.
  const CHALLENGES = [
    { id: 'paperhands', name: 'Paper Hands', text: 'Every jump has to end in a backflip, or you crash. Ride 800 m.',
      rules: { mustFlip: true, itemKinds: ['magnet', 'double', 'suit'] }, goal: ['dist', 800], prize: 400, biome: 'snow' },
    { id: 'rugseason', name: 'Rug Season', text: 'The mountain is full of holes. Ride 1,000 m.',
      rules: { gapRate: 3, rockRate: 0.5 }, goal: ['dist', 1000], prize: 450, biome: 'snow' },
    { id: 'whale', name: 'Whale Hunt', text: 'Chips everywhere, and they\'re worth double. Grab 300 in one run.',
      rules: { coinRate: 1.6, chipValue: 2, itemKinds: ['magnet', 'double'] }, goal: ['chips', 300], prize: 350, biome: 'sand' },
    { id: 'moon', name: 'Moon Mission', text: 'The flight suit never comes off. Pull 3 loops.',
      rules: { suitAlways: true, gapRate: 1.5 }, goal: ['loops', 3], prize: 500, biome: 'sand' },
    { id: 'liquidation', name: 'Liquidation Run', text: 'You keep getting faster and nothing slows you down. Survive 75 seconds.',
      rules: { rampUp: 0.012, speed: 1.15 }, goal: ['time', 75], prize: 600, biome: 'snow' },
    { id: 'wallstreet', name: 'Wall Street', text: 'Walls everywhere. Wall-slide 150 m in one run.',
      rules: { wallRate: 4, gapRate: 0.4 }, goal: ['wall', 150], prize: 500, biome: 'sand' },
    { id: 'hopium', name: 'Hopium Overdose', text: 'Gravity is a suggestion. Land a quad backflip.',
      rules: { gravity: 0.62 }, goal: ['maxFlips', 4], prize: 650, biome: 'snow' },
    { id: 'blackout', name: 'Blackout', text: 'The power\'s out and you can barely see. Ride 1,200 m.',
      rules: { dark: true }, goal: ['dist', 1200], prize: 700, biome: 'sand' },
  ];
  // The daily challenge picks one of these twists and a seed from today's date
  const DAILY_TWISTS = [
    { name: 'Rug Season', rules: { gapRate: 2.6, rockRate: 0.6 } },
    { name: 'Low Gravity', rules: { gravity: 0.7 } },
    { name: 'Whale Day', rules: { coinRate: 1.7, chipValue: 2 } },
    { name: 'Wall Street', rules: { wallRate: 3.5 } },
    { name: 'Rock Bottom', rules: { rockRate: 2.4, cliffRate: 2 } },
    { name: 'Wire Act', rules: { wireRate: 3.5 } },
    { name: 'Moon Day', rules: { suitAlways: true } },
    { name: 'Blackout', rules: { dark: true } },
    { name: 'Margin Call', rules: { rampUp: 0.008 } },
  ];

  const LINES = {
    landing: ['Landed on your face. Very on brand.', 'Gravity called your bluff.', 'Wrong side up. Like your portfolio.',
      'That landing has been reported to the authorities.', 'The snow saw that. The snow will remember.', 'Flipped too far. Story of your life.'],
    rock: ['Hit a rock. The rock is fine.', 'Rugged by a boulder.', 'Rock: 1. You: liquidated.', 'You found the floor. It was a rock.',
      'Nobody puts a rock there. Except the mountain. Every time.'],
    fall: ['Fell into the gap. It goes down further than your bankroll.', 'Rug pulled. Literally.', 'You jumped into the hole like it was a dip.',
      'Missed the other side. Withdrawal pending forever.'],
    noflip: ['No flip, no fun. Paper hands confirmed.', 'You jumped and didn\'t flip. The rules were very clear.'],
    time: ['Time\'s up. The mountain closes at the bell.', 'Survived. Barely. Like always.'],
    charm: ['The charm ate that one.', 'Lucky charm: gone. You: still here.', 'Saved by superstition.'],
    revive: ['Insurance paid out. First time in history.', 'Claim approved. Get back on the board.'],
    combo: ['Keep it going.', 'The mountain is impressed. Briefly.', 'Somebody screenshot this.', 'Variance owes you this one.'],
  };

  const api = { PERKS, RIDERS, BOARDS, TRAILS, UPGRADES, CONSUMABLES, DARES, CHALLENGES, DAILY_TWISTS, LINES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPDData = api;
})(typeof window !== 'undefined' ? window : globalThis);
