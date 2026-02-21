import mongoose, { Schema, Document } from "mongoose";

export interface ISettingsDoc extends Document {
  companyName: string;
  theme: string;
  reorderThreshold: number;
  lowStockThreshold: number;
  font: string;
  colorTheme: string;
  gradient: string;
  createdAt: Date;
  updatedAt: Date;
}

const settingsSchema = new Schema<ISettingsDoc>(
  {
    companyName: { type: String, default: "JOAP Hardware Trading" },
    theme: { type: String, default: "light" },
    reorderThreshold: { type: Number, default: 10 },
    lowStockThreshold: { type: Number, default: 20 },
    font: { type: String, default: "Inter" },
    colorTheme: { type: String, default: "blue" },
    gradient: { type: String, default: "none" },
  },
  { timestamps: true }
);

export default mongoose.model<ISettingsDoc>("Settings", settingsSchema);
