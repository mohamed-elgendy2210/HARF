import { randomBytes } from 'node:crypto';
import { AppError } from '../middleware/errors.js';
import {
  appointmentLocalLabel,
  addLocalDays,
  assertTimeZone,
  localDateKey,
  localDateTimeToUtc,
  localDayOfWeek,
  reservationKeys
} from '../lib/appointmentTime.js';
import { hasSpecialistVerificationDocuments, isProfessionalProfileComplete } from './authService.js';
import { isReadableName } from '../lib/nameValidation.js';
import { NOTIFICATION_TYPES } from './notificationTypes.js';

const APPOINTMENT_REQUEST_LIFETIME_MS = 48 * 60 * 60 * 1000;
const MINIMUM_APPOINTMENT_NOTICE_MS = 48 * 60 * 60 * 1000;

function idOf(record) {
  if (record && typeof record.toHexString === 'function') return record.toHexString();
  return String(record && typeof record === 'object' ? record._id ?? record.id : record);
}

function minuteOf(clockTime) {
  const [hour, minute] = clockTime.split(':').map(Number);
  return hour * 60 + minute;
}

function publicSpecialist(user) {
  const profile = user?.professionalProfile;
  if (!user || user.role !== 'specialist' || user.accountStatus !== 'active'
    || user.approvalStatus !== 'approved' || !user.emailVerifiedAt
    || profile?.publicListing !== true || !isProfessionalProfileComplete(profile)
    || !hasSpecialistVerificationDocuments(profile)) return null;
  return user;
}

function serializeAvailability(record) {
  if (!record) return null;
  return {
    timeZone: record.timeZone,
    appointmentPriceMinor: record.appointmentPriceMinor,
    appointmentCurrency: record.appointmentCurrency,
    appointmentDurationMinutes: record.appointmentDurationMinutes,
    vodafoneCash: record.vodafoneCash ?? { enabled: false, recipient: '', instructions: '' },
    instaPay: record.instaPay ?? { enabled: false, recipient: '', instructions: '' },
    weeklySchedule: record.weeklySchedule,
    exceptions: record.exceptions,
    updatedAt: record.updatedAt
  };
}

function serializeAppointment(record, viewerRole) {
  const specialist = record.specialistUserId && typeof record.specialistUserId === 'object'
    ? record.specialistUserId
    : null;
  const parent = record.parentUserId && typeof record.parentUserId === 'object'
    ? record.parentUserId
    : null;
  const child = record.childId && typeof record.childId === 'object' ? record.childId : null;
  const appointment = {
    id: idOf(record),
    childId: String(child?._id ?? record.childId),
    childName: child?.displayName ?? null,
    specialistId: String(specialist?._id ?? record.specialistUserId),
    specialistName: isReadableName(specialist?.professionalProfile?.displayName)
      ? specialist.professionalProfile.displayName
      : null,
    specialistProfilePhotoUrl: specialist?.professionalProfile?.profilePhoto?.storageName
      ? `/api/v1/directory/specialists/${idOf(specialist)}/photo`
      : null,
    specialty: specialist?.professionalProfile?.specialty ?? null,
    parentName: parent?.parentProfile?.displayName ?? null,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    timeZone: record.timeZone,
    durationMinutes: record.durationMinutes,
    amountMinor: record.amountMinor,
    currency: record.currency,
    status: record.status,
    requestedAt: record.requestedAt,
    expiresAt: record.expiresAt,
    decidedAt: record.decidedAt,
    acceptedAt: record.acceptedAt,
    rejectedAt: record.rejectedAt,
    expiredAt: record.expiredAt,
    decisionNote: record.decisionNote ?? '',
    sessionStatus: record.sessionStatus ?? 'not_started',
    sessionStartedAt: record.sessionStartedAt ?? null,
    sessionEndedAt: record.sessionEndedAt ?? null,
    sessionNoShowAt: record.sessionNoShowAt ?? null,
    sessionSpecialistNoShowAt: record.sessionSpecialistNoShowAt ?? null,
    meetingStatus: record.meeting?.status ?? (record.meetingProvisioningFailedAt ? 'failed' : null),
    meetingAvailable: Boolean(record.meeting?.roomName),
    earlyStart: record.earlyStart ? {
      status: record.earlyStart.status ?? null,
      requestedAt: record.earlyStart.requestedAt ?? null,
      respondedAt: record.earlyStart.respondedAt ?? null,
      acceptedAt: record.earlyStart.acceptedAt ?? null
    } : null,
    ...(record.payment ? { payment: viewerRole === 'specialist'
      ? { status: record.payment.status }
      : {
        status: record.payment.status,
        amountMinor: record.payment.amountMinor,
        currency: record.payment.currency,
        deadline: record.payment.deadline ?? null,
        method: record.payment.method ?? null,
        submittedAt: record.payment.submittedAt ?? null,
        receiptAvailable: Boolean(record.payment.receipt?.storageName),
        rejectionReason: record.payment.rejectionReason ?? '',
        history: (record.payment.history ?? []).map((item) => ({
          status: item.status,
          method: item.method,
          submittedAt: item.submittedAt,
          reviewedAt: item.reviewedAt,
          decisionNote: item.decisionNote ?? '',
          receiptAvailable: Boolean(item.receipt?.storageName)
        }))
      } } : {})
  };
  const report = record.parentProgressReport;
  const isPublishedReport = report?.status === 'published'
    || (!report?.status && report?.createdAt);
  if (viewerRole === 'parent' && isPublishedReport) {
    appointment.parentProgressReport = {
      status: 'published',
      summary: report.sessionSummary || report.summary || '',
      suggestedActivities: report.suggestedActivities ?? [],
      sessionSummary: report.sessionSummary || report.summary || '',
      sessionGoals: report.sessionGoals ?? '',
      activitiesPerformed: report.activitiesPerformed ?? '',
      specialistObservations: report.specialistObservations ?? '',
      positiveAchievements: report.positiveAchievements ?? '',
      furtherPractice: report.furtherPractice ?? '',
      parentRecommendations: report.parentRecommendations ?? '',
      nextSessionPlan: report.nextSessionPlan ?? '',
      createdAt: report.createdAt,
      publishedAt: report.publishedAt ?? report.createdAt
    };
  }
  if (viewerRole === 'specialist') {
    appointment.privateSpecialistNotes = record.privateSpecialistNotes ?? '';
    appointment.parentProgressReport = report?.createdAt
      ? report
      : null;
  }
  return appointment;
}

export class AppointmentService {
  constructor({
    repository,
    authRepository,
    childService,
    videoProviderService,
    notificationService,
    sessionPaymentRepository,
    paymentRepository,
    logger,
    specialistDocumentService,
    meetingRules = {},
    now = () => new Date()
  }) {
    this.repository = repository;
    this.authRepository = authRepository;
    this.childService = childService;
    this.videoProviderService = videoProviderService;
    this.notificationService = notificationService;
    this.sessionPaymentRepository = sessionPaymentRepository;
    this.paymentRepository = paymentRepository;
    this.logger = logger;
    this.specialistDocumentService = specialistDocumentService;
    this.meetingRules = {
      parentEarlyJoinMinutes: meetingRules.parentEarlyJoinMinutes ?? 10,
      specialistEarlyJoinMinutes: meetingRules.specialistEarlyJoinMinutes ?? 15,
      postAppointmentGraceMinutes: meetingRules.postAppointmentGraceMinutes ?? 30
    };
    this.now = now;
    this.expiryTimer = null;
  }

  startExpiryWorker() {
    if (this.expiryTimer) return;
    const expire = async () => {
      try {
        const now = this.now();
        const expiredPayments = await this.repository.listExpiredPaymentAppointments?.(now) ?? [];
        await this.repository.expirePending(now);
        for (const candidate of expiredPayments) {
          const appointment = await this.repository.claimExpiredPaymentNotification?.(candidate._id, now);
          if (!appointment) continue;
          await this.notify(appointment.parentUserId, {
            type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
            title: 'انتهت مهلة الدفع',
            message: 'انتهت مهلة دفع الجلسة وتم تحرير الموعد. يمكنك اختيار موعد آخر.',
            resourceType: 'appointment',
            resourceId: idOf(appointment),
            dedupeKey: `appointment-request:${idOf(appointment)}`,
            actionUrl: `/dashboard?section=appointments&appointmentId=${encodeURIComponent(idOf(appointment))}`
          });
          await this.notify(appointment.specialistUserId, {
            type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
            title: 'انتهت مهلة دفع الموعد',
            message: 'انتهت مهلة الدفع لطلب الموعد وتم تحرير الوقت المتاح.',
            resourceType: 'appointment',
            resourceId: idOf(appointment),
            dedupeKey: `appointment-request:${idOf(appointment)}`,
            actionUrl: `/specialist?section=appointments&appointmentId=${encodeURIComponent(idOf(appointment))}`
          });
        }
      } catch (error) {
        this.logger.error({ error }, 'Pending appointment expiration failed.');
      }
    };
    void expire();
    this.expiryTimer = setInterval(() => void expire(), 60 * 1000);
    this.expiryTimer.unref?.();
  }

  stopExpiryWorker() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
    this.expiryTimer = null;
  }

  async getSpecialistAvailability(specialistUserId) {
    const record = await this.repository.findAvailability(specialistUserId);
    return serializeAvailability(record);
  }

  async updateSpecialistAvailability(specialist, input) {
    if (!assertTimeZone(input.timeZone)) {
      throw new AppError(400, 'INVALID_TIME_ZONE', 'Choose a supported time zone.');
    }
    const userId = idOf(specialist);
    const record = await this.repository.saveAvailability(userId, input);
    await this.audit('specialist.availability_updated', specialist, userId, {
      exceptionCount: input.exceptions.length,
      configuredDays: input.weeklySchedule.filter(({ windows }) => windows.length > 0).length,
      appointmentDurationMinutes: input.appointmentDurationMinutes
    });
    return serializeAvailability(record);
  }

  async listPublicSpecialists() {
    const specialists = await this.authRepository.listPublicSpecialists();
    const availabilities = await this.repository.listAvailabilities(
      specialists.map((specialist) => specialist._id ?? specialist.id)
    );
    const availabilityBySpecialist = new Map(
      availabilities.map((availability) => [String(availability.specialistUserId), availability])
    );
    const available = [];
    for (const candidate of specialists) {
      const user = publicSpecialist(candidate);
      if (!user) continue;
      const availability = availabilityBySpecialist.get(idOf(user));
      const hasSlots = availability?.weeklySchedule?.some(({ windows }) => windows.length > 0)
        || availability?.exceptions?.some(({ windows }) => windows.length > 0);
      available.push({
        id: idOf(user),
        displayName: user.professionalProfile.displayName,
        specialty: user.professionalProfile.specialty,
        credentials: user.professionalProfile.credentials,
        bio: user.professionalProfile.bio,
        profilePhotoUrl: user.professionalProfile.profilePhoto
          ? `/api/v1/directory/specialists/${idOf(user)}/photo`
          : null,
        appointmentAvailable: Boolean(hasSlots && availability?.appointmentPriceMinor),
        ...(availability ? {
          appointmentPriceMinor: availability.appointmentPriceMinor,
          appointmentCurrency: availability.appointmentCurrency,
          appointmentDurationMinutes: availability.appointmentDurationMinutes,
          timeZone: availability.timeZone
        } : {})
      });
    }
    return available;
  }

  async getPublicProfilePhoto(specialistId) {
    const specialist = publicSpecialist(await this.authRepository.findUserById(specialistId));
    if (!specialist?.professionalProfile?.profilePhoto) {
      throw new AppError(404, 'SPECIALIST_PHOTO_NOT_FOUND', 'The specialist photo was not found.');
    }
    const photo = await this.specialistDocumentService.read(specialist.professionalProfile.profilePhoto);
    if (!photo) throw new AppError(404, 'SPECIALIST_PHOTO_NOT_FOUND', 'The specialist photo was not found.');
    return photo;
  }

  async getAvailableSlots(specialistId, { from, days = 14 }) {
    await this.repository.expirePending(this.now(), specialistId);
    const specialist = publicSpecialist(await this.authRepository.findUserById(specialistId));
    if (!specialist) throw new AppError(404, 'SPECIALIST_NOT_FOUND', 'The specialist profile was not found.');
    const availability = await this.repository.findAvailability(specialistId);
    if (!availability) return { specialistId, configured: false, timeZone: null, slots: [] };
    if (!assertTimeZone(availability.timeZone)) {
      throw new AppError(503, 'SPECIALIST_SCHEDULE_INVALID', 'The specialist schedule is temporarily unavailable.');
    }
    const now = this.now();
    const rangeStart = from ? new Date(from) : now;
    if (!Number.isFinite(rangeStart.getTime()) || rangeStart < new Date(now.getTime() - 86400000)) {
      throw new AppError(400, 'INVALID_AVAILABILITY_RANGE', 'The requested availability range is invalid.');
    }
    const dateStart = localDateKey(rangeStart, availability.timeZone);
    const dateEnd = addLocalDays(dateStart, days);
    const rangeEnd = new Date(rangeStart.getTime() + (days + 2) * 86400000);
    const occupied = await this.repository.findReservedAppointments(specialistId, rangeEnd, new Date(rangeStart.getTime() - 86400000));
    const reservedKeys = new Set(occupied.flatMap(({ reservationKeys: keys }) => keys.map((date) => new Date(date).getTime())));
    const exceptionsByDate = new Map(availability.exceptions.map((item) => [item.date, item.windows]));
    const slots = [];

    for (let date = dateStart; date < dateEnd; date = addLocalDays(date, 1)) {
      const windows = exceptionsByDate.has(date)
        ? exceptionsByDate.get(date)
        : availability.weeklySchedule.find(({ dayOfWeek }) => dayOfWeek === localDayOfWeek(date))?.windows ?? [];
      for (const window of windows) {
        const startLimit = minuteOf(window.start);
        const endLimit = minuteOf(window.end);
        for (let startMinute = startLimit; startMinute + availability.appointmentDurationMinutes <= endLimit; startMinute += 15) {
          const startClock = `${String(Math.floor(startMinute / 60)).padStart(2, '0')}:${String(startMinute % 60).padStart(2, '0')}`;
          const startsAt = localDateTimeToUtc(date, startClock, availability.timeZone);
          if (!startsAt
            || startsAt.getTime() < now.getTime() + MINIMUM_APPOINTMENT_NOTICE_MS
            || startsAt < rangeStart) continue;
          const keys = reservationKeys(startsAt, availability.appointmentDurationMinutes);
          if (!keys || keys.some((key) => reservedKeys.has(key.getTime()))) continue;
          slots.push({
            startsAt: startsAt.toISOString(),
            endsAt: new Date(startsAt.getTime() + availability.appointmentDurationMinutes * 60000).toISOString(),
            timeZone: availability.timeZone,
            durationMinutes: availability.appointmentDurationMinutes,
            amountMinor: availability.appointmentPriceMinor,
            currency: availability.appointmentCurrency
          });
        }
      }
    }
    return {
      specialistId: idOf(specialist),
      configured: true,
      timeZone: availability.timeZone,
      appointmentPriceMinor: availability.appointmentPriceMinor,
      appointmentCurrency: availability.appointmentCurrency,
      appointmentDurationMinutes: availability.appointmentDurationMinutes,
      slots
    };
  }

  async createAppointment(parent, input) {
    const parentUserId = idOf(parent);
    const child = await this.childService.getOwnedChild(parentUserId, input.childId);
    if (child.status !== 'active') throw new AppError(409, 'CHILD_PROFILE_INACTIVE', 'Appointments require an active child profile.');
    const selectedStart = new Date(input.startsAt);
    const selectedAvailability = await this.getAvailableSlots(input.specialistId, {
      from: selectedStart.toISOString(),
      days: 1
    });
    const slot = selectedAvailability.slots.find(({ startsAt }) => new Date(startsAt).getTime() === selectedStart.getTime());
    if (!slot) throw new AppError(409, 'APPOINTMENT_SLOT_UNAVAILABLE', 'That appointment time is no longer available.');
    const keys = reservationKeys(slot.startsAt, slot.durationMinutes);
    if (!keys) throw new AppError(400, 'INVALID_APPOINTMENT_TIME', 'The appointment time is invalid.');
    const requestedAt = this.now();
    try {
      const appointment = await this.repository.createAppointment({
        parentUserId,
        childId: input.childId,
        specialistUserId: input.specialistId,
        startsAt: new Date(slot.startsAt),
        endsAt: new Date(slot.endsAt),
        timeZone: slot.timeZone,
        durationMinutes: slot.durationMinutes,
        amountMinor: slot.amountMinor,
        currency: slot.currency,
        status: 'pending',
        requestedAt,
        expiresAt: new Date(Math.min(
          requestedAt.getTime() + APPOINTMENT_REQUEST_LIFETIME_MS,
          new Date(slot.startsAt).getTime()
        )),
        slotReserved: true,
        reservationKeys: keys
      });
      await this.audit('appointment.requested', parent, input.specialistId, {
        appointmentId: idOf(appointment),
        childId: input.childId,
        startsAt: slot.startsAt,
        amountMinor: slot.amountMinor,
        currency: slot.currency,
        durationMinutes: slot.durationMinutes
      });
      await this.notify(input.specialistId, {
        type: NOTIFICATION_TYPES.APPOINTMENT_REQUEST,
        title: 'طلب موعد جديد',
        message: 'لديك طلب موعد جديد بانتظار قرارك.',
        resourceType: 'appointment',
        resourceId: idOf(appointment),
        actionUrl: `/specialist?section=appointments&appointmentId=${encodeURIComponent(idOf(appointment))}`
      });
      try {
        const administrators = await this.authRepository.listActiveAdministrators?.() ?? [];
        await Promise.all(administrators.map((administrator) => this.notify(idOf(administrator), {
          type: NOTIFICATION_TYPES.APPOINTMENT_REQUEST,
          title: 'طلب جلسة جديد',
          message: 'تم إنشاء طلب جلسة جديد ويجري متابعته من الأخصائي.',
          resourceType: 'appointment',
          resourceId: idOf(appointment),
          actionUrl: '/admin?view=sessions'
        })));
      } catch (error) {
        this.logger?.error({ error, appointmentId: idOf(appointment) }, 'Administrator appointment notifications could not be loaded.');
      }
      return serializeAppointment(appointment, 'parent');
    } catch (error) {
      if (error.code === 11000) {
        throw new AppError(409, 'APPOINTMENT_SLOT_UNAVAILABLE', 'That appointment time was just booked. Choose another available time.');
      }
      throw error;
    }
  }

  async listAppointments(user) {
    const userId = idOf(user);
    await this.repository.expirePending(this.now(), user.role === 'specialist' ? userId : undefined);
    const records = user.role === 'parent'
      ? await this.repository.listParentAppointments(userId)
      : await this.repository.listSpecialistAppointments(userId);
    return Promise.all(records.map((record) => this.serializeForViewer(record, user.role)));
  }

  async assertSpecialistAssignedChild(specialistUserId, childId) {
    const assignment = await this.repository.findSpecialistChildAssignment(specialistUserId, childId);
    if (!assignment) {
      throw new AppError(404, 'SPECIALIST_CHILD_NOT_ASSIGNED', 'لا يتوفر ملف الطفل إلا ضمن موعد مؤكد مع هذا الأخصائي.');
    }
    return assignment;
  }

  async listAdminAppointments(query) {
    const result = await this.repository.listAdminAppointments(query);
    return {
      appointments: result.appointments.map((record) => ({
        id: idOf(record),
        parentId: idOf(record.parentId),
        parentName: record.parentName ?? null,
        childId: idOf(record.childId),
        childName: record.childName ?? null,
        specialistId: idOf(record.specialistId),
        specialistName: record.specialistName ?? null,
        startsAt: record.startsAt,
        endsAt: record.endsAt,
        timeZone: record.timeZone,
        durationMinutes: record.durationMinutes,
        status: record.status,
        sessionStatus: record.sessionStatus ?? 'not_started',
        sessionStartedAt: record.sessionStartedAt ?? null,
        sessionEndedAt: record.sessionEndedAt ?? null,
        sessionNoShowAt: record.sessionNoShowAt ?? null,
        sessionSpecialistNoShowAt: record.sessionSpecialistNoShowAt ?? null,
        meetingStatus: record.meeting?.status ?? (record.meetingProvisioningFailedAt ? 'failed' : null),
        meetingCreatedAt: record.meeting?.createdAt ?? null,
        meetingProvisioningErrorCode: record.meetingProvisioningErrorCode ?? '',
        meetingConfigured: Boolean(record.meeting?.roomName),
        createdAt: record.createdAt
      })),
      stats: result.stats,
      page: query.page,
      limit: query.limit,
      total: result.total,
      pages: Math.ceil(result.total / query.limit)
    };
  }

  async retryAdminMeeting(administrator, appointmentId) {
    const appointment = await this.repository.findAdminAppointment(appointmentId);
    if (!appointment) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (appointment.status !== 'accepted') {
      throw new AppError(409, 'APPOINTMENT_NOT_CONFIRMED', 'Only a confirmed appointment can have a meeting provisioned.');
    }
    if (appointment.meeting?.roomName) {
      throw new AppError(409, 'MEETING_ALREADY_CONFIGURED', 'This appointment already has a meeting room.');
    }
    if (new Date(appointment.startsAt).getTime() <= this.now().getTime()) {
      throw new AppError(409, 'MEETING_NOT_READY', 'A meeting cannot be provisioned for a past appointment.');
    }
    try {
      const ensured = await this.ensureMeeting(appointment, idOf(appointment.specialistUserId), { allowPast: false });
      if (ensured.created) await this.notifyMeetingReady(ensured.appointment);
      await this.audit('admin.appointment.meeting_provisioned', administrator, appointment.specialistUserId, {
        appointmentId,
        meetingCreatedAt: ensured.appointment.meeting?.createdAt
      });
      return {
        appointmentId,
        meetingStatus: ensured.appointment.meeting?.status ?? null,
        meetingConfigured: Boolean(ensured.appointment.meeting?.roomName)
      };
    } catch (error) {
      await this.audit('admin.appointment.meeting_provisioning_failed', administrator, appointment.specialistUserId, {
        appointmentId,
        errorCode: /^[A-Z0-9_]{1,80}$/.test(error.code ?? '') ? error.code : 'VIDEO_PROVIDER_ERROR'
      });
      throw error;
    }
  }

  async assertChildCanBeRemoved(parentUserId, childId) {
    await this.repository.expirePending(this.now());
    const blocker = await this.repository.findChildRemovalBlocker(parentUserId, childId, this.now());
    if (!blocker) return;
    if (blocker.status === 'accepted') {
      throw new AppError(409, 'CHILD_HAS_CONFIRMED_SESSION', 'لا يمكن إزالة ملف الطفل حاليًا لوجود جلسة مؤكدة لم تكتمل. يرجى إنهاء الجلسة أولًا.');
    }
    if (blocker.payment?.status === 'pending_verification'
      || ['awaiting_payment', 'payment_under_review'].includes(blocker.status)) {
      throw new AppError(409, 'CHILD_HAS_PENDING_PAYMENT', 'لا يمكن إزالة ملف الطفل لوجود دفعة جلسة معلّقة. يرجى إنهاء مراجعة الدفع أولًا.');
    }
    throw new AppError(409, 'CHILD_HAS_PENDING_SESSION', 'لا يمكن إزالة ملف الطفل لوجود طلب جلسة معلّق. يرجى معالجة الطلب أولًا.');
  }

  async getAppointment(user, appointmentId) {
    await this.repository.expirePending(this.now(), user.role === 'specialist' ? idOf(user) : undefined);
    const field = user.role === 'parent' ? 'parentUserId' : 'specialistUserId';
    const record = await this.repository.findOwnedAppointment(appointmentId, field, idOf(user));
    if (!record) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    return this.serializeForViewer(record, user.role);
  }

  async serializeForViewer(record, viewerRole) {
    const appointment = serializeAppointment(record, viewerRole);
    const earlyMinutes = viewerRole === 'specialist'
      ? this.meetingRules.specialistEarlyJoinMinutes
      : this.meetingRules.parentEarlyJoinMinutes;
    appointment.meetingJoinOpensAt = record.earlyStart?.status === 'accepted'
      ? new Date(record.earlyStart.acceptedAt ?? this.now()).toISOString()
      : new Date(
        new Date(record.startsAt).getTime() - earlyMinutes * 60 * 1000
      ).toISOString();
    appointment.meetingJoinClosesAt = new Date(
      new Date(record.endsAt).getTime() + this.meetingRules.postAppointmentGraceMinutes * 60 * 1000
    ).toISOString();
    appointment.meetingAvailable = Boolean(this.videoProviderService?.isConfigured()
      && record.status === 'accepted'
      && !['completed', 'no_show', 'specialist_no_show'].includes(record.sessionStatus)
      && !['ended', 'cancelled', 'failed'].includes(record.meeting?.status));
    appointment.meetingJoinAvailable = this.canJoinMeeting(record, viewerRole, this.now());
    if (viewerRole === 'parent' && appointment.parentProgressReport
      && !await this.childService.hasConsent(
        idOf(record.parentUserId),
        idOf(record.childId),
        'progress_reports'
      )) {
      delete appointment.parentProgressReport;
    }
    return appointment;
  }

  async decideAppointment(specialist, appointmentId, { decision, decisionNote }) {
    const specialistId = idOf(specialist);
    const now = this.now();
    await this.repository.expirePending(now, specialistId);
    let payment = null;
    let nextStatus = decision;
    if (decision === 'accepted') {
      const specialistAvailability = await this.repository.findAvailability(specialistId);
      const sessionSettings = this.sessionPaymentRepository
        ? await this.sessionPaymentRepository.getSettings()
        : null;
      const receivingSettings = this.paymentRepository
        ? await this.paymentRepository.getSettings()
        : null;
      const specialistMethods = {};
      if (specialistAvailability?.vodafoneCash?.enabled
        && specialistAvailability.vodafoneCash.recipient) {
        specialistMethods.vodafone_cash = {
          label: 'Vodafone Cash',
          recipient: specialistAvailability.vodafoneCash.recipient,
          instructions: specialistAvailability.vodafoneCash.instructions
        };
      }
      if (specialistAvailability?.instaPay?.enabled
        && specialistAvailability.instaPay.recipient) {
        specialistMethods.instapay = {
          label: 'InstaPay',
          recipient: specialistAvailability.instaPay.recipient,
          instructions: specialistAvailability.instaPay.instructions
        };
      }
      const methods = Object.keys(specialistMethods).length
        ? specialistMethods
        : {};
      if (!Object.keys(methods).length) {
        if (receivingSettings?.vodafoneCash?.enabled && receivingSettings.vodafoneCash.recipient) {
          methods.vodafone_cash = {
            label: 'Vodafone Cash',
            recipient: receivingSettings.vodafoneCash.recipient,
            instructions: receivingSettings.vodafoneCash.instructions
          };
        }
        if (receivingSettings?.instaPay?.enabled && receivingSettings.instaPay.recipient) {
          methods.instapay = {
            label: 'InstaPay',
            recipient: receivingSettings.instaPay.recipient,
            instructions: receivingSettings.instaPay.instructions
          };
        }
      }
      const paymentEnabled = sessionSettings?.enabled !== false;
      const ownedAppointment = await this.repository.findOwnedAppointment(
        appointmentId,
        'specialistUserId',
        specialistId
      );
      if (ownedAppointment && ['accepted', 'awaiting_payment', 'payment_under_review'].includes(ownedAppointment.status)
        && decision === 'accepted') {
        if (new Date(ownedAppointment.startsAt).getTime() <= now.getTime()) {
          return this.serializeForViewer(ownedAppointment, 'specialist');
        }
        const ensured = await this.ensureMeeting(ownedAppointment, specialistId, { allowPast: false });
        if (ensured.created) await this.notifyMeetingReady(ensured.appointment);
        return this.serializeForViewer(ensured.appointment, 'specialist');
      }
      if (!ownedAppointment || ownedAppointment.status !== 'pending') {
        throw new AppError(409, 'APPOINTMENT_ALREADY_DECIDED', 'طلب الموعد لم يعد بانتظار قرار الأخصائي.');
      }
      if (!Number.isInteger(ownedAppointment.amountMinor) || ownedAppointment.amountMinor < 100
        || ownedAppointment.currency !== 'EGP') {
        throw new AppError(409, 'INVALID_SESSION_PRICE', 'تعذر تحديد سعر صالح لهذه الجلسة. تواصل مع الإدارة.');
      }
      if (!paymentEnabled || !Object.keys(methods).length) {
        nextStatus = 'accepted';
        payment = null;
      } else {
        const deadline = new Date(Math.min(
        now.getTime() + (sessionSettings?.paymentDeadlineHours ?? 24) * 60 * 60 * 1000,
        new Date(ownedAppointment.startsAt).getTime()
        ));
        if (deadline <= now) throw new AppError(409, 'PAYMENT_DEADLINE_PASSED', 'انتهى موعد الدفع لهذه الجلسة.');
        nextStatus = 'awaiting_payment';
        payment = {
          status: 'awaiting_payment',
          amountMinor: ownedAppointment.amountMinor,
          currency: ownedAppointment.currency,
          deadline,
          methods,
          history: []
        };
      }
    }
    const updated = await this.repository.decideAppointment(
      appointmentId,
      specialistId,
      nextStatus,
      now,
      decisionNote,
      payment
    );
    if (!updated) {
      const owned = await this.repository.findOwnedAppointment(appointmentId, 'specialistUserId', specialistId);
      if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
      if (decision === 'accepted' && !this.sessionPaymentRepository && owned.status === 'accepted') {
        if (new Date(owned.startsAt).getTime() <= now.getTime()) {
          return this.serializeForViewer(owned, 'specialist');
        }
        const ensured = await this.ensureMeeting(owned, specialistId, { allowPast: false });
        if (ensured.created) await this.notifyMeetingReady(ensured.appointment);
        return this.serializeForViewer(ensured.appointment, 'specialist');
      }
      throw new AppError(409, owned.status === 'expired'
        ? 'APPOINTMENT_REQUEST_EXPIRED'
        : 'APPOINTMENT_ALREADY_DECIDED', 'This appointment request is no longer pending.');
    }
    await this.audit(`appointment.${decision}`, specialist, updated.parentUserId, {
      appointmentId,
      startsAt: updated.startsAt,
      decisionNote
    });
    let appointment = updated;
    if (decision === 'accepted' && !payment && this.videoProviderService?.isConfigured()
      && new Date(updated.startsAt).getTime() > now.getTime()) {
      const ensured = await this.ensureMeeting(updated, specialistId, { allowPast: false });
      appointment = ensured.appointment;
      if (ensured.created) await this.notifyMeetingReady(appointment);
    }
    if (decision !== 'accepted' || payment || !appointment.meeting?.roomName) {
      await this.notify(updated.parentUserId, {
        type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
        title: decision === 'accepted'
          ? payment ? 'وافق الأخصائي على طلب الجلسة' : 'تم تأكيد الموعد'
          : 'تم رفض طلب الموعد',
        message: decision === 'accepted'
          ? payment
            ? 'وافق الأخصائي على طلبك. أرسل قيمة الجلسة من تفاصيل الموعد لتأكيد الحجز.'
            : 'وافق الأخصائي على طلب الموعد.'
          : 'لم يتم قبول طلب الموعد. يمكنك اختيار موعد آخر.',
        resourceType: 'appointment',
        resourceId: appointmentId,
        actionUrl: `/dashboard?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
      });
    }
    return this.serializeForViewer(appointment, 'specialist');
  }

  async activatePaidAppointment(administrator, appointmentId) {
    const appointment = await this.repository.findAdminAppointment(appointmentId);
    if (!appointment || appointment.status !== 'accepted' || appointment.payment?.status !== 'approved') {
      throw new AppError(409, 'APPOINTMENT_PAYMENT_NOT_APPROVED', 'لا يمكن تفعيل الجلسة قبل اعتماد الدفع.');
    }
    if (new Date(appointment.startsAt).getTime() <= this.now().getTime()) return appointment;
    const ensured = await this.ensureMeeting(appointment, idOf(appointment.specialistUserId), { allowPast: false });
    return ensured.appointment;
  }

  async requestEarlyStart(specialist, appointmentId) {
    const specialistId = idOf(specialist);
    const now = this.now();
    const owned = await this.repository.findOwnedAppointment(appointmentId, 'specialistUserId', specialistId);
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (owned.status !== 'accepted'
      || (owned.sessionStatus ?? 'not_started') !== 'not_started'
      || new Date(owned.startsAt).getTime() <= now.getTime()) {
      throw new AppError(409, 'EARLY_START_NOT_AVAILABLE', 'يمكن إرسال طلب البدء المبكر فقط لجلسة مؤكدة ولم يحن موعدها.');
    }
    if (owned.payment && owned.payment.status !== 'approved') {
      throw new AppError(409, 'EARLY_START_PAYMENT_PENDING', 'لا يمكن طلب البدء المبكر قبل اعتماد دفع الجلسة بالكامل.');
    }
    const updated = await this.repository.requestEarlyStart(appointmentId, specialistId, now);
    if (!updated) throw new AppError(409, 'EARLY_START_REQUEST_UNAVAILABLE', 'يوجد طلب بدء مبكر قيد المعالجة أو أن الجلسة لم تعد قابلة للبدء.');
    await this.audit('appointment.early_start_requested', specialist, updated.parentUserId, {
      appointmentId,
      originalStartsAt: updated.startsAt
    });
    await this.notify(updated.parentUserId, {
      type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
      title: 'الأخصائي متاح لبدء الجلسة الآن',
      message: 'يريد الأخصائي بدء الجلسة قبل موعدها المحدد. وافق للموافقة على البدء المبكر.',
      resourceType: 'appointment',
      resourceId: appointmentId,
      actionUrl: `/dashboard?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
    });
    return this.serializeForViewer(updated, 'specialist');
  }

  async respondEarlyStart(parent, appointmentId, decision) {
    const now = this.now();
    const owned = await this.repository.findOwnedAppointment(appointmentId, 'parentUserId', idOf(parent));
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (owned.status !== 'accepted'
      || (owned.sessionStatus ?? 'not_started') !== 'not_started'
      || owned.earlyStart?.status !== 'pending') {
      throw new AppError(409, 'EARLY_START_REQUEST_NOT_PENDING', 'لا يوجد طلب بدء مبكر بانتظار ردك.');
    }
    if (decision === 'accepted' && owned.payment && owned.payment.status !== 'approved') {
      throw new AppError(409, 'EARLY_START_PAYMENT_PENDING', 'لا يمكن الموافقة على البدء المبكر قبل اعتماد الدفع.');
    }
    const updated = await this.repository.respondEarlyStart(
      appointmentId,
      idOf(parent),
      now,
      decision
    );
    if (!updated) throw new AppError(409, 'EARLY_START_RESPONSE_FAILED', 'تعذر حفظ رد البدء المبكر.');
    await this.audit(`appointment.early_start_${decision}`, parent, updated.specialistUserId, {
      appointmentId,
      originalStartsAt: updated.startsAt
    });
    await this.notify(updated.specialistUserId, {
      type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
      title: decision === 'accepted' ? 'وافق ولي الأمر على البدء المبكر' : 'رفض ولي الأمر البدء المبكر',
      message: decision === 'accepted'
        ? 'وافق ولي الأمر على بدء الجلسة الآن. يبقى الموعد المحفوظ بتاريخ الجلسة الأصلي.'
        : 'لم يوافق ولي الأمر على بدء الجلسة المبكر؛ سيبقى الموعد في موعده الأصلي.',
      resourceType: 'appointment',
      resourceId: appointmentId,
      actionUrl: `/specialist?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
    });
    let result = updated;
    if (decision === 'accepted' && this.videoProviderService?.isConfigured()) {
      const ensured = await this.ensureMeeting(updated, idOf(updated.specialistUserId), { allowPast: true });
      result = ensured.appointment;
    }
    return this.serializeForViewer(result, 'parent');
  }

  async startSession(specialist, appointmentId) {
    const now = this.now();
    const joinUntil = new Date(now.getTime() + this.meetingRules.specialistEarlyJoinMinutes * 60 * 1000);
    const owned = await this.repository.findOwnedAppointment(appointmentId, 'specialistUserId', idOf(specialist));
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    this.assertJoinable(owned, 'specialist', now);
    if (owned.sessionStatus === 'in_progress') return this.serializeForViewer(owned, 'specialist');
    const updated = await this.repository.startSession(
      appointmentId,
      idOf(specialist),
      now,
      joinUntil,
      Boolean(owned.meeting?.roomName)
    );
    if (!updated) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_STARTABLE', 'Only an eligible confirmed appointment can start.');
    }
    await this.audit('appointment.session_started', specialist, updated.parentUserId, {
      appointmentId,
      sessionStartedAt: now
    });
    return serializeAppointment(updated, 'specialist');
  }

  async markSpecialistNoShow(parent, appointmentId) {
    const now = this.now();
    const owned = await this.repository.findOwnedAppointment(
      appointmentId,
      'parentUserId',
      idOf(parent)
    );
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (new Date(owned.endsAt).getTime() > now.getTime()) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_ENDED', 'An appointment can be reported as a specialist no-show only after it ends.');
    }
    const updated = await this.repository.markSpecialistNoShow(
      appointmentId,
      idOf(parent),
      now,
      Boolean(owned.meeting?.roomName)
    );
    if (!updated) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_MARKABLE_SPECIALIST_NO_SHOW', 'Only a confirmed appointment that has not started can be reported as a specialist no-show.');
    }
    await this.audit('appointment.specialist_no_show_reported', parent, updated.specialistUserId, {
      appointmentId,
      sessionSpecialistNoShowAt: now
    });
    await this.notify(updated.specialistUserId, {
      type: NOTIFICATION_TYPES.SESSION_REPORT,
      title: 'أبلغ ولي الأمر عن عدم حضور الأخصائي',
      message: 'أبلغ ولي الأمر عن عدم حضور الأخصائي للموعد. راجع سجل المواعيد للتفاصيل.',
      resourceType: 'appointment',
      resourceId: appointmentId,
      actionUrl: `/specialist?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
    });
    return serializeAppointment(updated, 'parent');
  }

  async completeSession(specialist, appointmentId, { privateNotes, parentReport }) {
    const now = this.now();
    const owned = await this.repository.findOwnedAppointment(
      appointmentId,
      'specialistUserId',
      idOf(specialist)
    );
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (parentReport && !await this.childService.hasConsent(
      idOf(owned.parentUserId),
      idOf(owned.childId),
      'progress_reports'
    )) {
      throw new AppError(403, 'PROGRESS_REPORT_CONSENT_REQUIRED', 'The parent must enable progress-report consent before a report can be saved.');
    }
    const updated = await this.repository.completeSession(
      appointmentId,
      idOf(specialist),
      now,
      { privateNotes, parentReport, hasMeeting: Boolean(owned.meeting?.roomName) }
    );
    if (!updated) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_IN_PROGRESS', 'Only an in-progress appointment can be completed.');
    }
    await this.audit('appointment.session_completed', specialist, updated.parentUserId, {
      appointmentId,
      sessionEndedAt: now
    });
    await this.notify(updated.parentUserId, {
      type: NOTIFICATION_TYPES.SESSION_REPORT,
      title: 'تم إنهاء الجلسة',
      message: parentReport
        ? 'أنهى الأخصائي الجلسة وأعدّ ملخصًا تعليميًا متاحًا في لوحة الأسرة.'
        : 'أنهى الأخصائي الجلسة.',
      resourceType: 'appointment',
      resourceId: appointmentId,
      actionUrl: `/dashboard?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
    });
    return serializeAppointment(updated, 'specialist');
  }

  async saveSessionReportDraft(specialist, appointmentId, report) {
    const specialistUserId = idOf(specialist);
    const owned = await this.repository.findOwnedAppointment(
      appointmentId,
      'specialistUserId',
      specialistUserId
    );
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (owned.status !== 'accepted' || owned.sessionStatus !== 'completed') {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_COMPLETED', 'A session report can only be saved after the session is completed.');
    }
    if (!await this.childService.hasConsent(
      idOf(owned.parentUserId),
      idOf(owned.childId),
      'progress_reports'
    )) {
      throw new AppError(403, 'PROGRESS_REPORT_CONSENT_REQUIRED', 'The parent must enable progress-report consent before a report can be saved.');
    }
    const existing = owned.parentProgressReport;
    if (existing?.status === 'published' || (existing?.createdAt && !existing.status)) {
      throw new AppError(409, 'SESSION_REPORT_ALREADY_PUBLISHED', 'A published session report cannot be changed.');
    }
    const now = this.now();
    const updated = await this.repository.saveSessionReportDraft(
      appointmentId,
      specialistUserId,
      report,
      existing?.createdAt ?? now,
      now
    );
    if (!updated) {
      throw new AppError(409, 'SESSION_REPORT_NOT_EDITABLE', 'The session report is no longer available for editing.');
    }
    await this.audit('appointment.session_report_draft_saved', specialist, owned.parentUserId, {
      appointmentId,
      childId: idOf(owned.childId)
    });
    return serializeAppointment(updated, 'specialist');
  }

  async publishSessionReport(specialist, appointmentId) {
    const specialistUserId = idOf(specialist);
    const owned = await this.repository.findOwnedAppointment(
      appointmentId,
      'specialistUserId',
      specialistUserId
    );
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (owned.status !== 'accepted' || owned.sessionStatus !== 'completed') {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_COMPLETED', 'A session report can only be published after the session is completed.');
    }
    if (!await this.childService.hasConsent(
      idOf(owned.parentUserId),
      idOf(owned.childId),
      'progress_reports'
    )) {
      throw new AppError(403, 'PROGRESS_REPORT_CONSENT_REQUIRED', 'The parent must enable progress-report consent before a report can be published.');
    }
    const report = owned.parentProgressReport;
    if (report?.status === 'published' || (report?.createdAt && !report.status)) {
      return serializeAppointment(owned, 'specialist');
    }
    if (report?.status !== 'draft' || !report.sessionSummary?.trim()) {
      throw new AppError(409, 'SESSION_REPORT_INCOMPLETE', 'A session summary is required before the report can be published.');
    }
    const updated = await this.repository.publishSessionReport(
      appointmentId,
      specialistUserId,
      this.now()
    );
    if (!updated) {
      const current = await this.repository.findOwnedAppointment(
        appointmentId,
        'specialistUserId',
        specialistUserId
      );
      if (current?.parentProgressReport?.status === 'published') {
        return serializeAppointment(current, 'specialist');
      }
      throw new AppError(409, 'SESSION_REPORT_NOT_PUBLISHABLE', 'The session report could not be published.');
    }
    await this.audit('appointment.session_report_published', specialist, updated.parentUserId, {
      appointmentId,
      childId: idOf(updated.childId)
    });
    await this.notify(updated.parentUserId, {
      type: NOTIFICATION_TYPES.SESSION_REPORT,
      title: 'نشر الأخصائي تقرير الجلسة',
      message: 'أصبح تقرير الجلسة متاحًا في صفحة التقارير.',
      resourceType: 'appointment',
      resourceId: idOf(updated),
      dedupeKey: `session-report-published:${appointmentId}`,
      actionUrl: `/dashboard?section=reports&childId=${encodeURIComponent(idOf(updated.childId))}`
    });
    return serializeAppointment(updated, 'specialist');
  }

  async markSessionNoShow(specialist, appointmentId) {
    const now = this.now();
    const owned = await this.repository.findOwnedAppointment(
      appointmentId,
      'specialistUserId',
      idOf(specialist)
    );
    if (!owned) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    if (new Date(owned.endsAt).getTime() > now.getTime()) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_ENDED', 'An appointment can be marked as a no-show only after it ends.');
    }
    const updated = await this.repository.markSessionNoShow(
      appointmentId,
      idOf(specialist),
      now,
      Boolean(owned.meeting?.roomName)
    );
    if (!updated) {
      throw new AppError(409, 'APPOINTMENT_SESSION_NOT_MARKABLE_NO_SHOW', 'Only a confirmed appointment that has not started can be marked as a no-show.');
    }
    await this.audit('appointment.session_no_show', specialist, updated.parentUserId, {
      appointmentId,
      sessionNoShowAt: now
    });
    await this.notify(updated.parentUserId, {
      type: NOTIFICATION_TYPES.SESSION_REPORT,
      title: 'لم يحضر الطفل الجلسة',
      message: 'سجّل الأخصائي عدم حضور الطفل للموعد. يمكنك مراجعة سجل المواعيد لمزيد من التفاصيل.',
      resourceType: 'appointment',
      resourceId: appointmentId,
      actionUrl: `/dashboard?section=appointments&appointmentId=${encodeURIComponent(appointmentId)}`
    });
    return serializeAppointment(updated, 'specialist');
  }

  async createVideoRoomAccess(user, appointmentId) {
    const field = user.role === 'parent' ? 'parentUserId' : 'specialistUserId';
    let appointment = await this.repository.findOwnedAppointment(appointmentId, field, idOf(user));
    if (!appointment) throw new AppError(404, 'APPOINTMENT_NOT_FOUND', 'The appointment was not found.');
    const now = this.now();
    this.assertJoinable(appointment, user.role, now);
    if (!this.videoProviderService?.isConfigured()) {
      throw new AppError(503, 'VIDEO_PROVIDER_NOT_CONFIGURED', 'Video consultations are not configured.');
    }
    if (!appointment.meeting?.roomName) {
      const allowEarly = appointment.earlyStart?.status === 'accepted';
      if (!allowEarly && new Date(appointment.startsAt).getTime() > now.getTime()) {
        appointment = (await this.ensureMeeting(appointment, idOf(appointment.specialistUserId), { allowPast: false })).appointment;
      } else if (allowEarly) {
        appointment = (await this.ensureMeeting(appointment, idOf(appointment.specialistUserId), { allowPast: true })).appointment;
      }
    }
    if (!appointment.meeting || !['scheduled', 'live'].includes(appointment.meeting.status)) {
      throw new AppError(409, 'MEETING_NOT_AVAILABLE', 'This meeting is no longer available.');
    }
    const access = await this.videoProviderService.createRoomAccess({
      appointment: {
        id: idOf(appointment),
        startsAt: appointment.startsAt,
        endsAt: appointment.endsAt,
        sessionStatus: appointment.sessionStatus,
        meeting: appointment.meeting
      },
      participant: { userId: idOf(user), role: user.role }
    });
    if (access.roomName !== appointment.meeting.roomName
      || access.domain !== appointment.meeting.domain) {
      throw new AppError(502, 'VIDEO_PROVIDER_ROOM_MISMATCH', 'The video provider returned details for another meeting.');
    }
    return access;
  }

  canJoinMeeting(appointment, role, now) {
    if (!this.videoProviderService?.isConfigured()
      || appointment.status !== 'accepted'
      || ['completed', 'no_show', 'specialist_no_show'].includes(appointment.sessionStatus)
      || ['ended', 'cancelled', 'failed'].includes(appointment.meeting?.status)) return false;
    const earlyMinutes = role === 'specialist'
      ? this.meetingRules.specialistEarlyJoinMinutes
      : this.meetingRules.parentEarlyJoinMinutes;
    const opensAt = new Date(appointment.startsAt).getTime() - earlyMinutes * 60 * 1000;
    const closesAt = new Date(appointment.endsAt).getTime()
      + this.meetingRules.postAppointmentGraceMinutes * 60 * 1000;
    if (appointment.earlyStart?.status === 'accepted') {
      return now.getTime() <= closesAt;
    }
    return now.getTime() >= opensAt && now.getTime() <= closesAt;
  }

  assertJoinable(appointment, role, now) {
    if (appointment.status !== 'accepted') {
      throw new AppError(409, 'APPOINTMENT_NOT_CONFIRMED', 'Video access is available only for a confirmed appointment.');
    }
    if (['completed', 'no_show', 'specialist_no_show'].includes(appointment.sessionStatus)
      || ['ended', 'cancelled', 'failed'].includes(appointment.meeting?.status)) {
      throw new AppError(409, 'MEETING_NOT_AVAILABLE', 'This meeting is no longer available.');
    }
    const earlyMinutes = role === 'specialist'
      ? this.meetingRules.specialistEarlyJoinMinutes
      : this.meetingRules.parentEarlyJoinMinutes;
    const opensAt = new Date(appointment.startsAt).getTime() - earlyMinutes * 60 * 1000;
    const closesAt = new Date(appointment.endsAt).getTime()
      + this.meetingRules.postAppointmentGraceMinutes * 60 * 1000;
    if (appointment.earlyStart?.status !== 'accepted' && now.getTime() < opensAt) {
      throw new AppError(409, 'MEETING_NOT_OPEN_YET', 'The meeting can be joined shortly before the appointment.');
    }
    if (now.getTime() > closesAt) {
      throw new AppError(409, 'MEETING_JOIN_WINDOW_CLOSED', 'The meeting join period has ended.');
    }
  }

  async ensureMeeting(appointment, specialistId, { allowPast }) {
    if (appointment.meeting?.roomName) return { appointment, created: false };
    if (!this.videoProviderService?.isConfigured()) {
      const error = new AppError(503, 'VIDEO_PROVIDER_NOT_CONFIGURED', 'Video consultations are not configured.');
      await this.repository.recordMeetingProvisioningFailure(
        idOf(appointment),
        this.now(),
        error.code
      );
      throw error;
    }
    if (!allowPast && new Date(appointment.startsAt).getTime() <= this.now().getTime()) {
      throw new AppError(409, 'MEETING_NOT_READY', 'A meeting cannot be created for a past appointment.');
    }
    const roomName = randomBytes(32).toString('hex');
    let meeting;
    try {
      meeting = await this.videoProviderService.createMeetingRecord({
        appointment: {
          id: idOf(appointment),
          startsAt: appointment.startsAt,
          endsAt: appointment.endsAt
        },
        roomName
      });
    } catch (error) {
      const errorCode = /^[A-Z0-9_]{1,80}$/.test(error.code ?? '')
        ? error.code
        : 'VIDEO_PROVIDER_ERROR';
      await this.repository.recordMeetingProvisioningFailure(idOf(appointment), this.now(), errorCode);
      throw error;
    }
    const assigned = await this.repository.assignMeeting(idOf(appointment), specialistId, meeting);
    if (assigned) return { appointment: assigned, created: true };
    const current = await this.repository.findOwnedAppointment(idOf(appointment), 'specialistUserId', specialistId);
    if (!current?.meeting?.roomName) {
      throw new AppError(409, 'MEETING_ASSOCIATION_CONFLICT', 'The meeting could not be associated with this appointment.');
    }
    return { appointment: current, created: false };
  }

  async notifyMeetingReady(appointment) {
    const appointmentLabel = appointmentLocalLabel(appointment.startsAt, appointment.timeZone);
    for (const [recipientUserId, actionUrl] of [
      [appointment.parentUserId, '/dashboard?section=appointments'],
      [appointment.specialistUserId, `/specialist?section=appointments&appointmentId=${encodeURIComponent(idOf(appointment))}`]
    ]) {
      await this.notify(recipientUserId, {
        type: NOTIFICATION_TYPES.APPOINTMENT_DECISION,
        title: 'تم تأكيد الموعد والجلسة المرئية',
        message: `تم تأكيد الموعد يوم ${appointmentLabel}. تفاصيل الانضمام متاحة من لوحة المواعيد.`,
        resourceType: 'appointment',
        resourceId: idOf(appointment),
        actionUrl
      });
    }
  }

  async audit(action, actor, targetUserId, metadata) {
    await this.authRepository.createAuditEvent({
      action,
      actorUserId: idOf(actor),
      targetUserId,
      success: true,
      metadata
    });
  }

  async notify(recipientUserId, notification) {
    try {
      await this.notificationService?.notify(recipientUserId, notification);
    } catch (error) {
      this.logger.error({ error, recipientUserId, notificationType: notification.type }, 'Appointment notification could not be saved.');
    }
  }
}

export { serializeAppointment, serializeAvailability, APPOINTMENT_REQUEST_LIFETIME_MS };
