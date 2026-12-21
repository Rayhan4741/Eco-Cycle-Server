import { connectDatabase, disconnectDatabase } from "../config/db.js";
import { initAuth, getAuth } from "../config/auth.js";
import { env } from "../config/env.js";
import { User, UserRole } from "../models/User.js";
import { CollectionCategory } from "../models/CollectionCategory.js";
import { CollectionArea } from "../models/CollectionArea.js";
import { RecyclingCenter } from "../models/RecyclingCenter.js";
import { slugify } from "../utils/requestNumber.js";

async function ensureUser(params: {
  name: string;
  email: string;
  password: string;
  phone: string;
  role: UserRole;
  address?: string;
}) {
  const existing = await User.findOne({ email: params.email.toLowerCase() });
  if (existing) {
    existing.role = params.role;
    existing.isActive = true;
    if (!existing.phone && params.phone) existing.phone = params.phone;
    await existing.save();
    return { user: existing, created: false };
  }

  const auth = getAuth();
  const res = await auth.api.signUpEmail({
    body: {
      name: params.name,
      email: params.email.toLowerCase(),
      password: params.password,
      phone: params.phone,
    },
  });

  const updated = await User.findByIdAndUpdate(
    res.user.id,
    {
      $set: {
        role: params.role,
        phone: params.phone,
        address: params.address || "",
        isActive: true,
        emailVerified: true,
      },
    },
    { new: true }
  );

  return { user: updated, created: true };
}

export async function runSeed() {
  console.log("[Seed] Starting idempotent database seed...");

  // 1. Seed Initial Admin, Demo Operator, Demo Customer
  const adminRes = await ensureUser({
    name: env.ADMIN_NAME,
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    phone: env.ADMIN_PHONE,
    role: "ADMIN",
    address: "EcoCycle HQ, Gulshan-2, Dhaka",
  });
  console.log(`[Seed] Admin (${env.ADMIN_EMAIL}): ${adminRes.created ? "created" : "verified"}`);

  const operatorRes = await ensureUser({
    name: "Tariqul Islam",
    email: "operator@ecocycle.com",
    password: "Operator@123456",
    phone: "+8801700000002",
    role: "OPERATOR",
    address: "Mirpur Operations Hub, Dhaka",
  });
  console.log(
    `[Seed] Operator (operator@ecocycle.com): ${operatorRes.created ? "created" : "verified"}`
  );

  const customerRes = await ensureUser({
    name: "Nusrat Jahan",
    email: "customer@ecocycle.com",
    password: "Customer@123456",
    phone: "+8801700000003",
    role: "CUSTOMER",
    address: "House 14, Road 7, Dhanmondi, Dhaka",
  });
  console.log(
    `[Seed] Customer (customer@ecocycle.com): ${customerRes.created ? "created" : "verified"}`
  );

  // 2. Seed Sample Waste Categories
  const categories = [
    {
      name: "Plastic Waste",
      description:
        "Clean household and commercial recyclable plastics including PET bottles, HDPE containers, and packaging films.",
      image:
        "https://images.unsplash.com/photo-1605600659908-0ef719419d41?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 15,
      acceptedExamples: ["PET water bottles", "HDPE detergent jugs", "Food containers", "Plastic crates"],
      isActive: true,
    },
    {
      name: "Paper & Cardboard",
      description:
        "Dry newspapers, office papers, magazines, corrugated shipping cartons, and paperboard packaging.",
      image:
        "https://images.unsplash.com/photo-1585386959984-a4155224a1ad?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 12,
      acceptedExamples: ["Corrugated cardboard boxes", "Office paper", "Newspapers", "Magazines"],
      isActive: true,
    },
    {
      name: "Glass & Bottles",
      description:
        "Clear, green, and amber glass jars and beverage bottles sorted safely for cullet recovery.",
      image:
        "https://images.unsplash.com/photo-1611284446314-60a58ac0deb9?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 18,
      acceptedExamples: ["Beverage bottles", "Jam & pickle jars", "Sauce bottles", "Cosmetic glass"],
      isActive: true,
    },
    {
      name: "Metal & Cans",
      description:
        "Aluminum beverage cans, tin food cans, steel scrap, and clean household ferrous and non-ferrous metals.",
      image:
        "https://images.unsplash.com/photo-1532996122724-e3c354a0b15b?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 25,
      acceptedExamples: ["Aluminum cans", "Tin food cans", "Copper wire scraps", "Steel utensils"],
      isActive: true,
    },
    {
      name: "E-Waste & Electronics",
      description:
        "Responsible collection and dismantling of obsolete electronics, cables, small appliances, and batteries.",
      image:
        "https://images.unsplash.com/photo-1550009158-9ebf69173e03?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 45,
      acceptedExamples: ["Old smartphones & laptops", "Chargers & cables", "Keyboards", "Small appliances"],
      isActive: true,
    },
    {
      name: "Organic & Compostable",
      description:
        "Biodegradable kitchen scraps, garden trimmings, and green waste diverted from landfills into compost.",
      image:
        "https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?auto=format&fit=crop&w=900&q=80",
      pricePerKg: 10,
      acceptedExamples: ["Fruit & vegetable peels", "Coffee grounds", "Garden leaves", "Plant trimmings"],
      isActive: true,
    },
  ];

  for (const cat of categories) {
    const slug = slugify(cat.name);
    await CollectionCategory.findOneAndUpdate(
      { slug },
      { $setOnInsert: { ...cat, slug } },
      { upsert: true, new: true }
    );
  }
  console.log(`[Seed] Verified ${categories.length} waste categories.`);

  // 3. Seed Sample Collection Areas
  const areas = [
    { name: "Dhanmondi", city: "Dhaka", description: "Residential and commercial blocks 1-15", isActive: true },
    { name: "Gulshan", city: "Dhaka", description: "Gulshan-1, Gulshan-2, and diplomatic zones", isActive: true },
    { name: "Banani", city: "Dhaka", description: "Banani residential and office corridors", isActive: true },
    { name: "Uttara", city: "Dhaka", description: "Uttara Sectors 1 through 14", isActive: true },
    { name: "Mirpur", city: "Dhaka", description: "Mirpur DOHS, 10, 11, and 12", isActive: true },
    { name: "Agrabad", city: "Chattogram", description: "Commercial & nearby residential sectors", isActive: true },
  ];

  for (const area of areas) {
    await CollectionArea.findOneAndUpdate(
      { name: area.name, city: area.city },
      { $setOnInsert: area },
      { upsert: true, new: true }
    );
  }
  console.log(`[Seed] Verified ${areas.length} collection areas.`);

  // 4. Seed Sample Recycling Centers
  const centers = [
    {
      name: "Dhaka Green Polymer Recovery Facility",
      address: "Plot 22, Savar Industrial Park",
      city: "Dhaka",
      contactPhone: "+8801711000101",
      acceptedTypes: ["Plastic Waste", "Metal & Cans"],
      isActive: true,
    },
    {
      name: "EcoPaper & Glass Sorting Center",
      address: "Sector 8 Industrial Zone, Tongi",
      city: "Dhaka",
      contactPhone: "+8801711000102",
      acceptedTypes: ["Paper & Cardboard", "Glass & Bottles"],
      isActive: true,
    },
    {
      name: "SafeTech E-Waste & Compost Hub",
      address: "Keraniganj Eco Park, Road 4",
      city: "Dhaka",
      contactPhone: "+8801711000103",
      acceptedTypes: ["E-Waste & Electronics", "Organic & Compostable"],
      isActive: true,
    },
  ];

  for (const center of centers) {
    await RecyclingCenter.findOneAndUpdate(
      { name: center.name },
      { $setOnInsert: center },
      { upsert: true, new: true }
    );
  }
  console.log(`[Seed] Verified ${centers.length} recycling centers.`);
  console.log("[Seed] Done!");
}

// Run when invoked directly via `npm run seed`
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith("seed.ts") || process.argv[1].endsWith("seed.js"));

if (isDirectRun) {
  connectDatabase()
    .then(() => {
      initAuth();
      return runSeed();
    })
    .then(() => disconnectDatabase())
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("[Seed] Error:", err);
      process.exit(1);
    });
}
