// The product catalogue from reseller.pixelsub.shop, converted for this BDT store.
// Prices are USD x 125, rounded; stock flags are as of import. Edit both in the admin panel.
// Products flagged "personal" are delivered by the bot (botKey = the reseller slug); the three
// development services are "shared" (delivered by hand).
const RESELLER_PRODUCTS = [
  {
    "name": "Canva EDU Owner",
    "category": "graphics-tools",
    "image": "/products/mwb5pspr-18865056.webp",
    "badge": null,
    "featured": true,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "canva-edu-owner",
    "description": "১ বছরের Canva EDU Owner অ্যাকাউন্ট, ৩ মাস ওয়ারেন্টি। ৪৯৯ জন পর্যন্ত মেম্বার যোগ করা যায়।\nOutlook ইমেইল ও পাসওয়ার্ড দেওয়া হবে — শুধু Outlook রিকভারি ইমেইল পরিবর্তন করা যাবে।\nCanva অ্যাকাউন্টের কোনো তথ্য (নাম, ইমেইল ইত্যাদি) পরিবর্তন করলে ওয়ারেন্টি বাতিল।",
    "price": 615,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ বছর",
        "",
        615,
        null
      ]
    ]
  },
  {
    "name": "Claude 100$ Api warranty",
    "category": "ai-tools",
    "image": "/products/claude-logo.png",
    "badge": null,
    "featured": true,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "claude-100-api-warranty",
    "description": "৩০ দিনের ১০০$ Claude API। Claude Code, Cursor, Codex সহ সব অ্যাপে চলে।\nপুরো মেয়াদে ফুল ওয়ারেন্টি। অর্ডারের পরে অ্যাক্টিভেশন গাইড দেওয়া হবে।",
    "price": 250,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "৩০ দিন",
        "",
        250,
        null
      ]
    ]
  },
  {
    "name": "Grok Plus",
    "category": "ai-tools",
    "image": "/products/grok.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "grok-plus",
    "description": "প্রাইভেট Grok Plus অ্যাকাউন্ট, ১ মাসের জন্য।",
    "price": 655,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "১ মাস",
        "প্রাইভেট",
        655,
        null
      ]
    ]
  },
  {
    "name": "NordVpn Basic",
    "category": "vpn",
    "image": "/products/nordvpn.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "nordvpn-basic",
    "description": "৩ মাসের NordVPN Basic — দ্রুত ও নিরাপদ VPN।",
    "price": 490,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "৩ মাস",
        "",
        490,
        null
      ]
    ]
  },
  {
    "name": "MUSE AI 31B TOKEN",
    "category": "ai-tools",
    "image": "/products/muse.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "muse-ai-31b-token",
    "description": "Muse AI ৩১B টোকেন প্যাক — এআই কনটেন্ট তৈরির জন্য।",
    "price": 90,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        90,
        null
      ]
    ]
  },
  {
    "name": "CapCut Pro",
    "category": "graphics-tools",
    "image": "/products/mwb60xdk-931e26f9.png",
    "badge": null,
    "featured": true,
    "bestSeller": true,
    "delivery": "personal",
    "botKey": "capcut-pro",
    "description": "CapCut Pro প্যাক (১ মাস ও ৭ দিন) এবং ইন্ডু প্যাক (৬ মাস)। ওয়ারেন্টি Pro প্যাকের জন্য প্রযোজ্য।\n২টির বেশি ডিভাইসে ব্যবহার করলে অ্যাকাউন্ট লক হতে পারে এবং তা রিপ্লেস করা হবে না।",
    "price": 35,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "৬ মাস",
        "Personal · Indu Pack",
        945,
        null
      ],
      [
        "১ মাস",
        "Shared · Pro Pack",
        150,
        null
      ],
      [
        "৭ দিন",
        "Shared · Pro Pack",
        35,
        null
      ]
    ],
    "deviceSelect": true
  },
  {
    "name": "Chatgpt plus Gmail NW",
    "category": "ai-tools",
    "image": "/products/mwb625bn-eedcaf08.png",
    "badge": null,
    "featured": true,
    "bestSeller": true,
    "delivery": "personal",
    "botKey": "chatgpt-plus-gmail-nw",
    "description": "১ মাসের প্রাইভেট ChatGPT Plus (Gmail অ্যাকাউন্ট)। ইমেইল / পাসওয়ার্ড / 2FA ফরম্যাটে ডেলিভারি।\nএই প্যাকে কোনো ওয়ারেন্টি নেই। পাসওয়ার্ড বা 2FA পরিবর্তনের জন্য Passkey সেট করতে হতে পারে।",
    "price": 540,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ মাস",
        "",
        540,
        null
      ]
    ]
  },
  {
    "name": "500$ API CLaude",
    "category": "ai-tools",
    "image": "/products/claude-logo.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "500-api-claude",
    "description": "৩০ দিনের ৫০০$ Claude API। Claude Code, Cursor, Codex সহ সব অ্যাপে চলে। ফুল ওয়ারেন্টি।",
    "price": 810,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "৩০ দিন",
        "",
        810,
        null
      ]
    ]
  },
  {
    "name": "Telegram Bot Development",
    "category": "web-elements",
    "image": "/products/telegram-bot.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "shared",
    "botKey": "",
    "description": "PixelSub বটের মতো টেলিগ্রাম বট ডেভেলপমেন্ট। হোস্টিং অন্তর্ভুক্ত নয়।\nনিজের ডিজিটাল বিজনেস শুরু করার জন্য। বিস্তারিত জানতে হোয়াটসঅ্যাপে যোগাযোগ করুন।",
    "price": 12500,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        12500,
        null
      ]
    ]
  },
  {
    "name": "Complete Reseller Website",
    "category": "web-elements",
    "image": "/products/website.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "shared",
    "botKey": "",
    "description": "reseller.pixelsub.shop এর মতো পূর্ণাঙ্গ রিসেলার ওয়েবসাইট। হোস্টিং ও .shop ডোমেইন অন্তর্ভুক্ত।\nবিস্তারিত জানতে হোয়াটসঅ্যাপে যোগাযোগ করুন।",
    "price": 25000,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        25000,
        null
      ]
    ]
  },
  {
    "name": "Proton Vpn",
    "category": "vpn",
    "image": "/products/mwkpcxs7-fcb5c9f8.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "proton-vpn",
    "description": "প্রাইভেট Proton VPN অ্যাকাউন্ট, ফুল অ্যাক্সেস। ১০টি ডিভাইস, ১৪০+ দেশের সার্ভার।\nহাই-স্পিড, স্ট্রিমিং ও গেমিংয়ের উপযোগী। Secure Core, Kill Switch ও নো-লগ পলিসি।",
    "price": 175,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        175,
        null
      ]
    ]
  },
  {
    "name": "Alight Motion",
    "category": "graphics-tools",
    "image": "/products/alight-motion.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "alight-motion",
    "description": "১ বছরের Alight Motion অ্যাকাউন্ট। ইমেইল দিয়ে লগইন করে OTP কোড দিয়ে অ্যাক্টিভ করতে হয়।\n৩০ দিনের গ্যারান্টি।",
    "price": 20,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ বছর",
        "",
        20,
        null
      ]
    ]
  },
  {
    "name": "Email Outlook",
    "category": "software",
    "image": "/products/outlook.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "email-outlook",
    "description": "নতুন Outlook ইমেইল অ্যাকাউন্ট — রোজকার ইমেইল, অ্যাকাউন্ট খোলা ও অনলাইন সার্ভিসে সাইন-আপের জন্য।",
    "price": 20,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        20,
        null
      ]
    ]
  },
  {
    "name": "API Token codex",
    "category": "ai-tools",
    "image": "/products/mwl5emo2-a874bfc0.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "api-token-codex",
    "description": "৫০M টোকেনের Codex API, ২ দিনের মেয়াদ। Codex, Cursor, VS Code সহ সব টুলে চলে।\nপ্রোডাক্ট পেজের নির্দেশনা অনুযায়ী কোড রিডিম করে সেটআপ করতে হবে।",
    "price": 375,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "২ দিন",
        "৫০M টোকেন",
        375,
        null
      ]
    ]
  },
  {
    "name": "ChatGPT Go",
    "category": "ai-tools",
    "image": "/products/mwl5gkil-c9033b3f.png",
    "badge": null,
    "featured": false,
    "bestSeller": true,
    "delivery": "personal",
    "botKey": "chatgpt-go",
    "description": "৩ মাসের ChatGPT Go — Gmail অ্যাকাউন্ট, আগে থেকেই অ্যাক্টিভ।\nইমেইল + পাসওয়ার্ড + 2FA দেওয়া হবে; পাসওয়ার্ড ও 2FA পরিবর্তন করা যাবে। ৩ দিন (৭২ ঘণ্টা) ওয়ারেন্টি।",
    "price": 565,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "৩ মাস",
        "",
        565,
        null
      ]
    ]
  },
  {
    "name": "ElevenLabs Creator",
    "category": "ai-tools",
    "image": "/products/elevenlabs.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "elevenlabs-creator",
    "description": "৩ মাসের ElevenLabs Creator প্ল্যান + ১ বছরের Eleven Reader Ultra। ১০ দিন ওয়ারেন্টি।\nস্টুডেন্ট স্ট্যাটাস ভেরিফাইড; অ্যাক্টিভেশনের সময় নিজের কার্ড যোগ করতে হতে পারে।",
    "price": 875,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "৩ মাস",
        "",
        875,
        null
      ]
    ]
  },
  {
    "name": "Adobe Express Premium",
    "category": "graphics-tools",
    "image": "/products/adobe-express.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "adobe-express-premium",
    "description": "৬ মাসের Adobe Express Premium, অফিশিয়াল প্রোমো লিংকের মাধ্যমে আপনার নিজের অ্যাকাউন্টে অ্যাক্টিভ হয়।\nকোনো কার্ড লাগে না। অ্যাক্টিভেশনের পরে ওয়ারেন্টি নেই; ৫ দিন পর্যন্ত হোল্ড ওয়ারেন্টি।",
    "price": 25,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        25,
        null
      ]
    ]
  },
  {
    "name": "Telegram Bot + Hosting",
    "category": "web-elements",
    "image": "/products/telegram-bot.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "shared",
    "botKey": "",
    "description": "টেলিগ্রাম বট ও ই-কমার্স রিসেলার ওয়েবসাইট ডেভেলপমেন্ট (হোস্টিং সহ)। PixelSub এর মতো নিজের ব্যবসা শুরু করুন।\nপ্যাকেজ ও বিস্তারিত জানতে হোয়াটসঅ্যাপে যোগাযোগ করুন।",
    "price": 18750,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "স্ট্যান্ডার্ড",
        "",
        18750,
        null
      ]
    ]
  },
  {
    "name": "Netflix 4K Premium",
    "category": "streaming",
    "image": "/products/mwo0ym9v-ec9c5fad.png",
    "badge": null,
    "featured": true,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "netflix-4k-premium",
    "description": "Netflix 4K Premium — পুরো ১ মাস ব্যবহারের ফুল ওয়ারেন্টি।\nআলাদা প্রোফাইল ও পিন, ইমেইল|পাসওয়ার্ড ফরম্যাট। কোড ও হাউসহোল্ড ভেরিফাই করার আলাদা ওয়েবসাইট আছে।",
    "price": 375,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ মাস",
        "",
        375,
        null
      ]
    ]
  },
  {
    "name": "Gemini Plus [No Card]",
    "category": "ai-tools",
    "image": "/products/mwo0z8os-b20e1116.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "gemini-plus-no-card",
    "description": "৬ মাসের Gemini Plus — কোনো কার্ড লাগবে না।",
    "price": 85,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "৬ মাস",
        "",
        85,
        null
      ]
    ]
  },
  {
    "name": "HMA VPN",
    "category": "vpn",
    "image": "/products/hma-vpn.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "hma-vpn",
    "description": "১ মাসের HMA VPN অ্যাকাউন্ট।",
    "price": 70,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "১ মাস",
        "",
        70,
        null
      ]
    ]
  },
  {
    "name": "Canva Business",
    "category": "graphics-tools",
    "image": "/products/mwqwx73o-ed747d1b.webp",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "canva-business",
    "description": "১ মাসের Canva Business — রেডিমেড অ্যাকাউন্ট, ১০০ জন পর্যন্ত মেম্বার।\nপ্রিমিয়াম বিজনেস ফিচার, ৩০ দিন মেয়াদ ও পুরো ১ মাস ওয়ারেন্টি।",
    "price": 225,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ মাস",
        "",
        225,
        null
      ]
    ]
  },
  {
    "name": "Capcut Pro Individual",
    "category": "graphics-tools",
    "image": "/products/mwqwxrsr-2563f697.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "capcut-pro-individual",
    "description": "CapCut Pro Individual প্যাক — ১ মাস ও ১২ মাসের অপশন।",
    "price": 185,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "১২ মাস",
        "Personal",
        2500,
        null
      ],
      [
        "১ মাস",
        "Personal",
        185,
        null
      ]
    ],
    "deviceSelect": true
  },
  {
    "name": "Chatgpt plus 20D Warranty",
    "category": "ai-tools",
    "image": "/products/mwqwy4zl-1e174775.png",
    "badge": null,
    "featured": false,
    "bestSeller": true,
    "delivery": "personal",
    "botKey": "chatgpt-plus-20d-warranty",
    "description": "১ মাসের প্রাইভেট ChatGPT Plus (Gmail অ্যাকাউন্ট), ২০ দিন ওয়ারেন্টি।\nইমেইল / পাসওয়ার্ড / 2FA ফরম্যাট। ১ ঘণ্টার মধ্যে 2FA পরিবর্তন করে নিতে হবে।",
    "price": 900,
    "originalPrice": null,
    "inStock": true,
    "plans": [
      [
        "১ মাস",
        "",
        900,
        null
      ]
    ]
  },
  {
    "name": "Chatgpt Plus full warranty",
    "category": "ai-tools",
    "image": "/products/mwqwynbp-f2db02fc.png",
    "badge": null,
    "featured": false,
    "bestSeller": false,
    "delivery": "personal",
    "botKey": "chatgpt-plus-full-warranty",
    "description": "১ মাসের ChatGPT Plus — পুরো মেয়াদে ফুল ওয়ারেন্টি।",
    "price": 1055,
    "originalPrice": null,
    "inStock": false,
    "plans": [
      [
        "১ মাস",
        "",
        1055,
        null
      ]
    ]
  }
];

module.exports = { RESELLER_PRODUCTS };
