import mongoose from 'mongoose';

const deletedAccountSchema = new mongoose.Schema({
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, unique: true },
  googleSubject: { type: String, trim: true, maxlength: 255, default: null },
  role: { type: String, enum: ['parent', 'specialist'], required: true },
  deletedAt: { type: Date, required: true }
}, { timestamps: false, versionKey: false, strict: 'throw' });

deletedAccountSchema.index({ googleSubject: 1 }, { unique: true, sparse: true, name: 'deleted_account_google_subject_unique' });

export const DeletedAccount = mongoose.models.DeletedAccount
  ?? mongoose.model('DeletedAccount', deletedAccountSchema);
