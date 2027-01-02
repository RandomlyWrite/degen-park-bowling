/* data.js - drivers and perks, karts, paint, exhaust, upgrades, items, classes, cup points, daily twists and trash talk.
   Everything here is original to Degen Park. Play chips only, no real money. */
(function (root) {
  'use strict';

  // Perk classes carry over from Degen Park Lanes and Downhill, retuned for karts.
  const PERKS = {
    heavy:   { name: 'Heavy Bag',    text: 'Higher top speed, wider turns, shrugs off bumps', stats: { top: 1.05, turn: 0.93, mass: 1.35 } },
    hook:    { name: 'Natural Hook', text: 'Drift boosts charge faster',                      stats: { charge: 1.25 } },
    steady:  { name: 'Steady Hands', text: 'Tighter turns, less slow-down off the road',      stats: { turn: 1.08, offroad: 1.25 } },
    magnet:  { name: 'Pin Magnet',   text: 'Grabs chips and dice from further away',          stats: { grab: 1.6 } },
    hustler: { name: 'Side Hustler', text: 'Every chip pays 1.25 at the cashier',             stats: { chipMult: 1.25 } },
    wobbly:  { name: 'Wobbly Wrist', text: 'Quick off the line, lower top speed',            stats: { accel: 1.22, top: 0.97 } },
    sniper:  { name: 'Sniper',       text: 'Better dice rolls and faster thrown items',       stats: { luck: 1, shot: 1.25 } },
    chaos:   { name: 'Chaos Agent',  text: 'A random perk every race',                        stats: {} },
  };
  // [slug, name, perk, price] - price 0 means free from the start. Same hand-picked perks as the Lanes.
  const DRIVERS = [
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

  // Kart bodies: cut paper shapes the renderer knows. Stats are multipliers around 1.
  const KARTS = [
    { id: 'box', name: 'Cardboard Racer', price: 0, text: 'Tape, hope and a lawnmower engine', stats: { top: 1, accel: 1, turn: 1, mass: 1 }, shape: 'box', base: '#b08a5a', trim: '#ffd27a' },
    { id: 'cart', name: 'Shopping Cart', price: 300, text: 'Grips like it has a grudge', stats: { top: 0.98, accel: 1.08, turn: 1.1, mass: 0.85 }, shape: 'cart', base: '#8d96a8', trim: '#5ff3e0' },
    { id: 'chair', name: 'High Roller Chair', price: 450, text: 'A casino stool with a jet engine', stats: { top: 1.04, accel: 0.95, turn: 0.98, mass: 1 }, shape: 'chair', base: '#6b1f3a', trim: '#ff4fa3' },
    { id: 'slot', name: 'One Armed Bandit', price: 600, text: 'A slot machine on wheels. Heavy. Loud.', stats: { top: 1.06, accel: 0.9, turn: 0.94, mass: 1.5 }, shape: 'slot', base: '#2a2f8a', trim: '#ffd23f' },
    { id: 'coffin', name: 'Night Shift Coffin', price: 750, text: 'Drives like it has nothing to lose', stats: { top: 1.03, accel: 1.02, turn: 1.04, mass: 1.15 }, shape: 'coffin', base: '#221d2b', trim: '#39ff88' },
    { id: 'rocket', name: 'Green Candle', price: 1000, text: 'Only goes up. Until it doesn\'t.', stats: { top: 1.08, accel: 1.05, turn: 0.92, mass: 0.9 }, shape: 'rocket', base: '#1f7a45', trim: '#39ff88' },
  ];
  const PAINTS = [
    { id: 'stock', name: 'Stock Paper', price: 0, color: null },
    { id: 'flamingo', name: 'Flamingo', price: 120, color: '#ff4fa3' },
    { id: 'toxic', name: 'Toxic', price: 120, color: '#39ff88' },
    { id: 'ice', name: 'Cold Wallet', price: 150, color: '#5ff3e0' },
    { id: 'gold', name: 'House Money', price: 250, color: '#ffd23f' },
    { id: 'blood', name: 'Bad Beat', price: 200, color: '#e23b3b' },
    { id: 'void', name: 'Void', price: 300, color: '#0d0b10' },
  ];
  const EXHAUSTS = [
    { id: 'none', name: 'Plain Smoke', price: 0, color: '#9a93a6' },
    { id: 'neon', name: 'Neon Pink', price: 150, color: '#ff4fa3' },
    { id: 'matrix', name: 'Green Candles', price: 200, color: '#39ff88' },
    { id: 'gold', name: 'Gold Dust', price: 300, color: '#ffd23f' },
    { id: 'rainbow', name: 'Hopium', price: 450, color: 'rainbow' },
  ];
  // Each upgrade has 5 levels.
  const UPGRADES = [
    { id: 'engine', name: 'Engine', text: 'Top speed up 1.2% a level', prices: [150, 300, 500, 800, 1200] },
    { id: 'tires', name: 'Sticky Tires', text: 'Turns and grip up a little a level', prices: [150, 300, 500, 800, 1200] },
    { id: 'turbo', name: 'Turbo Valve', text: 'Drift and pump boosts last longer', prices: [200, 400, 650, 950, 1400] },
    { id: 'luck', name: 'Loaded Dice', text: 'Dice rolls lean a little better', prices: [200, 400, 650, 950, 1400] },
  ];
  // Single-use, armed for the next race.
  const CONSUMABLES = [
    { id: 'headstart', name: 'Head Start', price: 60, text: 'Launch off the line with a pump' },
    { id: 'pocket', name: 'Pocket Dice', price: 80, text: 'Start holding a random item' },
    { id: 'armor', name: 'Bulletproof Vest', price: 100, text: 'Blocks the first hit you take' },
  ];

  // Items come out of the spinning paper dice. weight[place bucket]: 0 = leaders, 1 = middle, 2 = back, 3 = last two
  const ITEMS = {
    pump:    { name: 'Pump',          text: 'Instant boost',                        w: [2, 5, 6, 4] },
    pump3:   { name: 'Triple Pump',   text: 'Three boosts, one at a time',          w: [0, 2, 4, 6] },
    rug:     { name: 'Rug',           text: 'Drop it behind you. Whoever hits it spins', w: [9, 5, 2, 1] },
    candle:  { name: 'Red Candle',    text: 'Fires straight ahead and bounces off walls', w: [6, 6, 4, 2] },
    margin:  { name: 'Margin Call',   text: 'Homes in on the kart ahead of you',    w: [1, 4, 6, 6] },
    diamond: { name: 'Diamond Hands', text: 'Blocks one hit for 8 seconds',         w: [6, 4, 3, 2] },
    airdrop: { name: 'Airdrop',       text: '5 chips and a little push',            w: [5, 4, 2, 1] },
    whale:   { name: 'Whale Splash',  text: 'A wave hits everyone ahead of you',    w: [0, 0, 1, 3] },
  };

  // Speed classes: stakes. cpu = rival skill, speed = global speed.
  const CLASSES = [
    { id: 'penny', name: 'Penny Slots', speed: 0.9, cpu: 0.78, prize: 1 },
    { id: 'dollar', name: 'Dollar Table', speed: 1, cpu: 0.9, prize: 1.5 },
    { id: 'high', name: 'High Roller', speed: 1.12, cpu: 1, prize: 2.2 },
  ];
  // Cup points by finishing place, 1st to 8th.
  const POINTS = [15, 12, 10, 8, 6, 4, 2, 1];
  // Chips paid by place for a single race (before the class multiplier).
  const PRIZE = [120, 90, 70, 50, 35, 25, 15, 10];

  const DAILY_TWISTS = [
    { id: 'mirror', name: 'Mirror World', text: 'The track is flipped left to right', rules: { mirror: true } },
    { id: 'rugs', name: 'Rug Season', text: 'Rugs already on the road', rules: { rugs: 14 } },
    { id: 'pumps', name: 'Pump and Dump', text: 'The dice only roll pumps and red candles', rules: { items: ['pump', 'pump3', 'candle'] } },
    { id: 'fog', name: 'Blackout', text: 'Thick fog. You can barely see the next turn', rules: { fog: true } },
    { id: 'whales', name: 'Whale Day', text: 'Chips on the road are worth double', rules: { chipValue: 2 } },
    { id: 'heavy', name: 'Sharks in the Water', text: 'The rivals drive like High Rollers', rules: { cpu: 1.06 } },
    { id: 'nodice', name: 'No Dice', text: 'No items. Just driving', rules: { items: [] } },
  ];

  const LINES = {
    win: ['First place. The house is furious.', 'Winner winner, instant noodle dinner.', 'You won. Screenshot it before it goes to zero.', 'First. Nobody will believe you.'],
    podium: ['On the podium. Close enough to brag.', 'Top three. Your mom would be proud. Maybe.', 'Podium. Not rich, just less poor.'],
    mid: ['Middle of the pack. Like your portfolio.', 'Not last. That counts for something. Not much.', 'You finished. The bar was on the floor and you cleared it.'],
    last: ['Last place. Exit liquidity confirmed.', 'Dead last. The rugs had a great day.', 'Bottom of the table. Consistent, at least.'],
    hit: ['Rugged.', 'Margin called.', 'Liquidated.', 'Paper hands.', 'Bad beat.', 'Dumped on.'],
    splash: ['A whale moved the market.', 'Everybody got splashed.'],
  };

  const api = { PERKS, DRIVERS, KARTS, PAINTS, EXHAUSTS, UPGRADES, CONSUMABLES, ITEMS, CLASSES, POINTS, PRIZE, DAILY_TWISTS, LINES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DPKData = api;
})(typeof window !== 'undefined' ? window : globalThis);
