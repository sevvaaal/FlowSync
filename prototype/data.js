// Sample data. All restaurants, guests and travel times are invented.
// Times are minutes after midnight; days are counted from today (0 = today).
const SAMPLE = {
  now: 18 * 60 + 45,
  traffic: "NORMAL",
  users: [
    { id: "u-guest", name: "Deniz A.", email: "guest@flowsync.test", password: "sample", role: "GUEST", sharing: "ASK_FIRST" },
    { id: "u-moda", name: "Moda Staff", email: "moda@flowsync.test", password: "sample", role: "STAFF", restaurantId: "r-moda" },
    { id: "u-karakoy", name: "Karaköy Staff", email: "karakoy@flowsync.test", password: "sample", role: "STAFF", restaurantId: "r-karakoy" },
  ],
  restaurants: [
    { id: "r-moda", name: "Moda Sofrası", area: "Moda, Kadıköy", food: "Home cooking", seats: 12, grace: 10 },
    { id: "r-karakoy", name: "Karaköy Balıkhane", area: "Karaköy, Beyoğlu", food: "Fish", seats: 12, grace: 10 },
  ],
  bookings: [
    { id: "b-1", restaurantId: "r-moda", guestName: "Ada K.", day: 0, time: 1140, party: 2, eta: 1138, sharing: "AUTO_SHARE" },
    { id: "b-2", restaurantId: "r-moda", guestName: "Mert S.", day: 0, time: 1170, party: 6, eta: 1169, sharing: "PRIVATE" },
    { id: "b-3", restaurantId: "r-moda", guestName: "Selin T.", day: 0, time: 1170, party: 5, eta: 1168, sharing: "AUTO_SHARE" },
    { id: "b-4", restaurantId: "r-moda", guestName: "Lara T.", day: 0, time: 1230, party: 3, eta: 1230, sharing: "AUTO_SHARE" },
    { id: "b-5", restaurantId: "r-karakoy", guestName: "Can B.", day: 0, time: 1200, party: 10, eta: 1197, sharing: "AUTO_SHARE" },
  ],
};

const SLOTS = Array.from({ length: 13 }, (_, i) => 19 * 60 + i * 15); // 19:00 to 22:00
const DAYS = 7;
const PLACES = {
  maslak: { name: "Maslak", x: 178, y: 22 },
  besiktas: { name: "Beşiktaş", x: 168, y: 92 },
  atasehir: { name: "Ataşehir", x: 306, y: 150 },
  "r-moda": { x: 206, y: 186 },
  "r-karakoy": { x: 134, y: 122 },
};
const MODES = { DRIVE: "Car", METRO: "Metro", WALK: "Walk" };
const TRAFFIC = { NORMAL: ["Normal", 1], HEAVY: ["Heavy", 1.5], JAM: ["Jam", 2] };

// Minutes on an evening with normal traffic, and the other road for drivers.
const FATIH = "the Fatih Sultan Mehmet Bridge";
const TRIPS = {
  "maslak r-moda": { DRIVE: 36, METRO: 52, WALK: 210, other: FATIH, otherExtra: 5 },
  "besiktas r-moda": { DRIVE: 26, METRO: 41, WALK: 160, other: FATIH, otherExtra: 9 },
  "atasehir r-moda": { DRIVE: 22, METRO: 38, WALK: 130, other: "the coast road", otherExtra: 4 },
  "maslak r-karakoy": { DRIVE: 27, METRO: 31, WALK: 170, other: "the Kağıthane tunnel", otherExtra: 4 },
  "besiktas r-karakoy": { DRIVE: 14, METRO: 22, WALK: 48, other: "Dolmabahçe", otherExtra: 3 },
  "atasehir r-karakoy": { DRIVE: 33, METRO: 44, WALK: 230, other: FATIH, otherExtra: 8 },
};
