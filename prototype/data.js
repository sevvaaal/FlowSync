// Sample data. All restaurants, guests and travel times are invented.
// Times are minutes after midnight; days are counted from today (0 = today).

const SLOTS = Array.from({ length: 13 }, (_, i) => 19 * 60 + i * 15); // 19:00 to 22:00
const DAYS = 7;
const MODES = { DRIVE: "Car", METRO: "Metro", WALK: "Walk" };
const TRAFFIC = { NORMAL: ["Normal", 1], HEAVY: ["Heavy", 1.5], JAM: ["Jam", 2] };

// x and y are positions on the sketch map (360 x 215).
// extra: how much longer the other bridge takes for a driver who has to cross.
const STARTS = {
  maslak: { name: "Maslak", side: "EUROPE", x: 178, y: 22, extra: 5 },
  besiktas: { name: "Beşiktaş", side: "EUROPE", x: 157, y: 88, extra: 9 },
  atasehir: { name: "Ataşehir", side: "ASIA", x: 306, y: 152, extra: 8 },
};
const BRIDGES = { usual: { x: 208, y: 95 }, other: { x: 240, y: 52, name: "the Fatih Sultan Mehmet Bridge" } };

// Minutes on an evening with normal traffic, from each start: [car, metro, walk].
const RESTAURANTS = [
  { id: "r-moda", name: "Moda Sofrası", area: "Moda", district: "Kadıköy", food: "Home cooking", side: "ASIA", x: 206, y: 186,
    maslak: [36, 52, 210], besiktas: [26, 41, 160], atasehir: [22, 38, 130] },
  { id: "r-karakoy", name: "Karaköy Balıkhane", area: "Karaköy", district: "Beyoğlu", food: "Fish", side: "EUROPE", x: 132, y: 123,
    maslak: [27, 31, 170], besiktas: [14, 22, 48], atasehir: [33, 44, 230] },
  { id: "r-emirgan", name: "Lale Bahçe", area: "Emirgan", district: "Sarıyer", food: "Grill", side: "EUROPE", x: 224, y: 30,
    maslak: [14, 30, 70], besiktas: [18, 32, 95], atasehir: [34, 62, 250] },
  { id: "r-bebek", name: "Mavi İskele", area: "Bebek", district: "Beşiktaş", food: "Seafood", side: "EUROPE", x: 204, y: 58,
    maslak: [18, 34, 95], besiktas: [12, 22, 62], atasehir: [30, 52, 210] },
  { id: "r-ortakoy", name: "Köşe Meze", area: "Ortaköy", district: "Beşiktaş", food: "Meze", side: "EUROPE", x: 188, y: 80,
    maslak: [22, 36, 110], besiktas: [8, 14, 30], atasehir: [27, 46, 190] },
  { id: "r-carsi", name: "Çarşı Ocakbaşı", area: "Çarşı", district: "Beşiktaş", food: "Kebab", side: "EUROPE", x: 174, y: 99,
    maslak: [24, 34, 120], besiktas: [6, 7, 8], atasehir: [26, 44, 190] },
  { id: "r-nisantasi", name: "Nar Mutfak", area: "Nişantaşı", district: "Şişli", food: "Modern Turkish", side: "EUROPE", x: 136, y: 78,
    maslak: [20, 22, 105], besiktas: [10, 18, 32], atasehir: [30, 46, 200] },
  { id: "r-bomonti", name: "Kırmızı Fırın", area: "Bomonti", district: "Şişli", food: "Pizza", side: "EUROPE", x: 118, y: 58,
    maslak: [18, 20, 92], besiktas: [14, 24, 45], atasehir: [32, 48, 210] },
  { id: "r-cihangir", name: "Teras Yedi", area: "Cihangir", district: "Beyoğlu", food: "Mediterranean", side: "EUROPE", x: 150, y: 109,
    maslak: [26, 30, 140], besiktas: [12, 18, 42], atasehir: [31, 45, 215] },
  { id: "r-balat", name: "Haliç Lokantası", area: "Balat", district: "Fatih", food: "Home cooking", side: "EUROPE", x: 94, y: 106,
    maslak: [28, 38, 150], besiktas: [20, 34, 85], atasehir: [38, 56, 240] },
  { id: "r-yesilkoy", name: "Rüzgâr Balık", area: "Yeşilköy", district: "Bakırköy", food: "Fish", side: "EUROPE", x: 28, y: 152,
    maslak: [38, 62, 300], besiktas: [36, 58, 260], atasehir: [48, 66, 330] },
  { id: "r-kuzguncuk", name: "Erguvan Sofra", area: "Kuzguncuk", district: "Üsküdar", food: "Vegetarian", side: "ASIA", x: 222, y: 126,
    maslak: [28, 46, 180], besiktas: [16, 28, 120], atasehir: [20, 34, 120] },
  { id: "r-cengelkoy", name: "Kıyı Köfte", area: "Çengelköy", district: "Üsküdar", food: "Köfte", side: "ASIA", x: 248, y: 94,
    maslak: [26, 52, 170], besiktas: [18, 38, 130], atasehir: [22, 40, 125] },
  { id: "r-caddebostan", name: "Sahil Makarna", area: "Caddebostan", district: "Kadıköy", food: "Italian", side: "ASIA", x: 242, y: 198,
    maslak: [40, 62, 250], besiktas: [32, 52, 200], atasehir: [18, 30, 100] },
  { id: "r-atasehir", name: "Anadolu Tandır", area: "Barbaros", district: "Ataşehir", food: "Kebab", side: "ASIA", x: 282, y: 136,
    maslak: [35, 58, 260], besiktas: [30, 50, 210], atasehir: [6, 12, 15] },
];

// No phone number in Turkey starts with 0 after the area code, so these cannot belong to anybody.
RESTAURANTS.forEach((r, i) => { r.phone = `${r.side === "ASIA" ? "0216" : "0212"} 000 00 ${String(i + 1).padStart(2, "0")}`; });

const SAMPLE = {
  version: 2, // raise it when the sample bookings change
  now: 18 * 60 + 45,
  traffic: "NORMAL",
  users: [
    { id: "u-guest", name: "Deniz A.", email: "guest@flowsync.test", password: "sample", role: "GUEST", sharing: "ASK_FIRST" },
    // One staff account for each restaurant: moda@flowsync.test, karakoy@flowsync.test, ...
    ...RESTAURANTS.map((r) => ({
      id: r.id.replace("r-", "u-"), name: `${r.name} staff`, email: `${r.id.slice(2)}@flowsync.test`, password: "sample",
      role: "STAFF", restaurantId: r.id,
    })),
  ],
  // The part of a restaurant that its staff can change.
  restaurants: RESTAURANTS.map((r) => ({ id: r.id, name: r.name, seats: 12, grace: 10 })),
  bookings: [
    { id: "b-1", restaurantId: "r-moda", guestName: "Ada K.", day: 0, time: 1140, party: 2, eta: 1138, sharing: "AUTO_SHARE" },
    { id: "b-2", restaurantId: "r-moda", guestName: "Mert S.", day: 0, time: 1140, party: 4, eta: 1139, sharing: "PRIVATE" },
    { id: "b-3", restaurantId: "r-moda", guestName: "Selin T.", day: 0, time: 1155, party: 2, eta: 1153, sharing: "AUTO_SHARE" },
    { id: "b-4", restaurantId: "r-moda", guestName: "Lara T.", day: 0, time: 1230, party: 3, eta: 1230, sharing: "AUTO_SHARE" },
    { id: "b-5", restaurantId: "r-karakoy", guestName: "Can B.", day: 0, time: 1200, party: 10, eta: 1197, sharing: "AUTO_SHARE" },
    // Two bookings this evening for each of the other restaurants.
    ...RESTAURANTS.slice(2).flatMap((r, i) => [
      { id: `b-${10 + 2 * i}`, guestName: ["Ece D.", "Bora Y.", "Naz P.", "Emre G."][i % 4], time: SLOTS[i % 5], party: 2 + (i % 5), sharing: "AUTO_SHARE" },
      { id: `b-${11 + 2 * i}`, guestName: ["Kaan U.", "İpek Ç.", "Ozan R."][i % 3], time: SLOTS[4 + (i % 6)], party: 4 + (i % 4), sharing: i % 2 ? "PRIVATE" : "AUTO_SHARE" },
    ].map((b) => ({ ...b, restaurantId: r.id, day: 0, eta: b.time - (i % 4) }))),
  ],
};
