import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().trim().min(2, "Category name must be at least 2 characters").max(80),
  description: z.string().trim().min(10, "Description must be at least 10 characters").max(600),
  image: z.string().trim().url("A valid image URL is required"),
  pricePerKg: z.coerce.number().min(0, "Price per kg cannot be negative"),
  acceptedExamples: z.array(z.string().trim().min(1)).default([]),
  isActive: z.boolean().optional().default(true),
});

export const updateCategorySchema = createCategorySchema.partial();

export const createAreaSchema = z.object({
  name: z.string().trim().min(2, "Area name is required").max(80),
  city: z.string().trim().min(2, "City or district is required").max(80),
  description: z.string().trim().max(400).optional().default(""),
  isActive: z.boolean().optional().default(true),
});

export const updateAreaSchema = createAreaSchema.partial();

export const createRecyclingCenterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(300),
  city: z.string().trim().min(2).max(80),
  contactPhone: z.string().trim().max(30).optional().default(""),
  acceptedTypes: z.array(z.string().trim().min(1)).optional().default([]),
  isActive: z.boolean().optional().default(true),
});

export const updateRecyclingCenterSchema = createRecyclingCenterSchema.partial();

export const createOperatorSchema = z.object({
  name: z.string().trim().min(2, "Full name is required").max(100),
  email: z.string().trim().email("Valid email address is required").toLowerCase(),
  phone: z.string().trim().min(6, "Phone number is required").max(25),
  password: z.string().min(6, "Temporary password must be at least 6 characters").max(100),
});

export const updateOperatorSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().min(6).max(25).optional(),
  address: z.string().trim().max(300).optional(),
  image: z.string().trim().url().or(z.literal("")).optional(),
  isActive: z.boolean().optional(),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters").max(100).optional(),
  phone: z.string().trim().max(25).optional(),
  address: z.string().trim().max(300).optional(),
  image: z.string().trim().url().or(z.literal("")).optional(),
});

export const createRequestSchema = z.object({
  items: z
    .array(
      z.object({
        categoryId: z.string().min(1, "Category is required"),
        estimatedWeightKg: z.coerce
          .number()
          .positive("Estimated weight must be greater than 0")
          .max(10000),
        description: z.string().trim().max(300).optional().default(""),
        wasteImageUrl: z.string().trim().url().or(z.literal("")).optional().default(""),
      })
    )
    .min(1, "Select at least one waste category"),
  pickupAddress: z.string().trim().min(5, "Pickup address is required").max(300),
  areaId: z.string().min(1, "Collection area is required"),
  preferredDate: z.string().min(1, "Preferred pickup date is required"),
  preferredTimeSlot: z.string().trim().min(2, "Preferred time slot is required").max(60),
  additionalInstructions: z.string().trim().max(500).optional().default(""),
});

export const approveRequestSchema = z.object({
  operatorId: z.string().min(1, "An active operator must be selected"),
  note: z.string().trim().max(300).optional(),
});

export const reassignOperatorSchema = z.object({
  operatorId: z.string().min(1, "An active operator must be selected"),
  note: z.string().trim().max(300).optional(),
});

export const rejectRequestSchema = z.object({
  rejectionReason: z.string().trim().min(5, "Please provide a rejection reason").max(500),
});

export const cancelRequestSchema = z.object({
  cancellationReason: z.string().trim().max(500).optional().default("Cancelled by user"),
});

export const schedulePickupSchema = z.object({
  confirmedPickupDate: z.string().min(1, "Confirmed pickup date is required"),
  confirmedTimeSlot: z.string().trim().min(2, "Confirmed time slot is required").max(60),
  note: z.string().trim().max(300).optional(),
});

export const recordCollectionSchema = z.object({
  items: z
    .array(
      z.object({
        categoryId: z.string().min(1),
        actualWeightKg: z.coerce
          .number()
          .positive("Actual weight must be greater than 0")
          .max(10000),
      })
    )
    .min(1),
  collectionProofImage: z.string().trim().url().or(z.literal("")).optional().default(""),
  collectionNotes: z.string().trim().max(500).optional().default(""),
  collectedAt: z.string().optional(),
});

export const saveRecyclingRecordSchema = z.object({
  categoryId: z.string().min(1, "Category ID is required"),
  recyclableWeightKg: z.coerce.number().min(0, "Recyclable weight cannot be negative"),
  nonRecyclableWeightKg: z.coerce.number().min(0, "Non-recyclable weight cannot be negative"),
  recyclingCenterId: z.string().optional().or(z.literal("")),
  processingNotes: z.string().trim().max(500).optional().default(""),
  processingStatus: z.enum(["PENDING", "PROCESSED"]).default("PROCESSED"),
});

export const aiChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(2000),
      })
    )
    .min(1)
    .max(20),
});
