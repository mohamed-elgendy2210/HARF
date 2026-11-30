import mongoose from 'mongoose';
import { Appointment } from '../models/Appointment.js';
import { AuditEvent } from '../models/AuditEvent.js';
import { AuthToken } from '../models/AuthToken.js';
import { Child } from '../models/Child.js';
import { ChildConsent } from '../models/ChildConsent.js';
import { ChildGameRewardState } from '../models/ChildGameRewardState.js';
import { ChildLevelProgress } from '../models/ChildLevelProgress.js';
import { ChildReward } from '../models/ChildReward.js';
import { GameAnswerReceipt } from '../models/GameAnswerReceipt.js';
import { GameAttempt } from '../models/GameAttempt.js';
import { LearningPathAssignment } from '../models/LearningPathAssignment.js';
import { LearningProgress } from '../models/LearningProgress.js';
import { LearningQuestionnaireResponse } from '../models/LearningQuestionnaireResponse.js';
import { Notification } from '../models/Notification.js';
import { PaymentRequest } from '../models/PaymentRequest.js';
import { RewardTransaction } from '../models/RewardTransaction.js';
import { Session } from '../models/Session.js';
import { SpecialistAvailability } from '../models/SpecialistAvailability.js';
import { Subscription } from '../models/Subscription.js';
import { Testimonial } from '../models/Testimonial.js';
import { User } from '../models/User.js';
import { DeletedAccount } from '../models/DeletedAccount.js';
import { AppError } from '../middleware/errors.js';

const PRIVATE_FILE_ID = /^[a-f\d-]{36}$/i;

function normalizeDeletedEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function receiptFiles(receipt) {
  return typeof receipt?.storageName === 'string' && PRIVATE_FILE_ID.test(receipt.storageName)
    ? [receipt]
    : [];
}

function accountAppointmentsFilter(userId) {
  return { $or: [{ parentUserId: userId }, { specialistUserId: userId }] };
}

export function createAccountDeletionRepository() {
  return {
    async getAccountDeletionArtifacts(userId) {
      const target = await User.findById(userId)
        .select('role professionalProfile.profilePhoto professionalProfile.medicalCardFront professionalProfile.medicalCardBack')
        .lean();
      if (!target) throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'الحساب المطلوب حذفه غير موجود.');

      const [appointments, paymentRequests] = await Promise.all([
        Appointment.find(accountAppointmentsFilter(userId)).select('payment').lean(),
        target.role === 'parent'
          ? PaymentRequest.find({ parentUserId: userId }).select('receipt').lean()
          : []
      ]);
      return {
        target,
        specialistDocuments: target.professionalProfile ?? {},
        sessionReceipts: appointments.flatMap(({ payment }) => [
          ...receiptFiles(payment?.receipt),
          ...(payment?.history ?? []).flatMap(({ receipt }) => receiptFiles(receipt))
        ]),
        subscriptionReceipts: paymentRequests.flatMap(({ receipt }) => receiptFiles(receipt))
      };
    },

    async deleteAccountWithToken({ actorId, targetId, tokenHash, purpose, now }) {
      const session = await mongoose.startSession();
      let deletedRole = '';
      try {
        await session.withTransaction(async () => {
          const token = await AuthToken.findOneAndDelete({
            tokenHash,
            userId: actorId,
            purpose,
            expiresAt: { $gt: now },
            ...(purpose === 'admin_account_deletion' ? { subjectUserId: targetId } : {})
          }).session(session);
          if (!token) {
            throw new AppError(400, 'INVALID_OR_EXPIRED_TOKEN', 'رابط تأكيد الحذف غير صالح أو انتهت صلاحيته.');
          }

          const actor = await User.findById(actorId).populate('adminRoleId').session(session);
          const target = await User.findById(targetId).session(session);
          if (!actor || !target || !['parent', 'specialist'].includes(target.role)) {
            throw new AppError(404, 'ACCOUNT_NOT_FOUND', 'الحساب المطلوب حذفه غير موجود.');
          }
          if (purpose === 'parent_account_deletion') {
            if (String(actor._id) !== String(target._id)
              || actor.role !== 'parent'
              || actor.accountStatus !== 'active'
              || !actor.emailVerifiedAt) {
              throw new AppError(403, 'FORBIDDEN', 'لا يمكن تأكيد حذف هذا الحساب.');
            }
          } else if (purpose === 'admin_account_deletion') {
            const permissions = actor.adminRoleId?.permissions ?? [];
            if (actor.role !== 'admin'
              || actor.accountStatus !== 'active'
              || actor.approvalStatus !== 'approved'
              || !actor.emailVerifiedAt
              || !permissions.includes('users.delete')) {
              throw new AppError(403, 'FORBIDDEN', 'لم يعد حساب المسؤول مخولًا بحذف الحسابات.');
            }
          } else {
            throw new AppError(400, 'INVALID_DELETION_TOKEN', 'نوع رابط تأكيد الحذف غير صالح.');
          }

          deletedRole = target.role;
          const childIds = deletedRole === 'parent'
            ? (await Child.find({ parentUserId: targetId }).select('_id').session(session).lean())
              .map(({ _id }) => _id)
            : [];
          const appointments = await Appointment.find(accountAppointmentsFilter(targetId))
            .select('_id')
            .session(session)
            .lean();
          const paymentRequests = deletedRole === 'parent'
            ? await PaymentRequest.find({ parentUserId: targetId }).select('_id').session(session).lean()
            : [];
          const relatedIds = [targetId, ...childIds, ...appointments.map(({ _id }) => _id),
            ...paymentRequests.map(({ _id }) => _id)];

          if (childIds.length) {
            const childFilter = { childId: { $in: childIds } };
            await ChildConsent.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await ChildGameRewardState.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await ChildLevelProgress.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await ChildReward.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await GameAnswerReceipt.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await GameAttempt.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await LearningPathAssignment.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await LearningProgress.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await LearningQuestionnaireResponse.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await RewardTransaction.deleteMany({ $or: [{ parentUserId: targetId }, childFilter] }, { session });
            await Child.deleteMany({ parentUserId: targetId }, { session });
          }

          if (deletedRole === 'parent') {
            await Testimonial.deleteMany({ parentUserId: targetId }, { session });
            await PaymentRequest.updateMany({ parentUserId: targetId }, {
              $set: { open: false },
              $unset: { receipt: 1 }
            }, { session });
            await Subscription.updateMany({ parentUserId: targetId }, {
              $unset: { reason: 1 }
            }, { session });
          } else {
            await SpecialistAvailability.deleteMany({ specialistUserId: targetId }, { session });
          }

          const appointmentFilter = accountAppointmentsFilter(targetId);
          const retainedAppointments = await Appointment.find(appointmentFilter).session(session);
          for (const appointment of retainedAppointments) {
            appointment.slotReserved = false;
            appointment.reservationKeys = [];
            appointment.meeting = undefined;
            appointment.privateSpecialistNotes = '';
            appointment.parentProgressReport = undefined;
            if (appointment.payment) {
              appointment.payment.receipt = undefined;
              appointment.payment.rejectionReason = '';
              appointment.payment.history = (appointment.payment.history ?? []).map((review) => ({
                ...review.toObject?.() ?? review,
                receipt: undefined,
                decisionNote: ''
              }));
            }
            await appointment.save({ session });
          }
          await Appointment.updateMany({
            ...appointmentFilter,
            startsAt: { $gt: now },
            status: { $nin: ['rejected', 'expired'] }
          }, {
            $set: { status: 'expired', expiredAt: now }
          }, { session });

          await Notification.deleteMany({
            $or: [
              { recipientUserId: targetId },
              { resourceId: { $in: relatedIds } }
            ]
          }, { session });
          await AuditEvent.deleteMany({
            $or: [{ actorUserId: targetId }, { targetUserId: targetId }]
          }, { session });
          await Session.deleteMany({ userId: targetId }, { session });
          await AuthToken.deleteMany({ userId: targetId }, { session });
          const deletion = await User.deleteOne({ _id: targetId }, { session });
          if (deletion.deletedCount !== 1) {
            throw new AppError(409, 'ACCOUNT_DELETION_FAILED', 'تعذر حذف الحساب. حاول مرة أخرى.');
          }
          await DeletedAccount.updateOne(
            { email: normalizeDeletedEmail(target.email) },
            {
              $set: {
                email: normalizeDeletedEmail(target.email),
                googleSubject: target.googleSubject ?? null,
                role: target.role,
                deletedAt: now
              }
            },
            { upsert: true, runValidators: true, session }
          );
        });
      } finally {
        await session.endSession();
      }
      return { role: deletedRole };
    }
  };
}
