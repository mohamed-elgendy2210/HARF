import { AuditEvent } from '../models/AuditEvent.js';
import { AuthToken } from '../models/AuthToken.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { DeletedAccount } from '../models/DeletedAccount.js';

export const PUBLIC_SPECIALIST_PROJECTION = [
  'role',
  'approvalStatus',
  'accountStatus',
  'emailVerifiedAt',
  'professionalProfile.displayName',
  'professionalProfile.specialty',
  'professionalProfile.credentials',
  'professionalProfile.bio',
  'professionalProfile.publicListing',
  'professionalProfile.profilePhoto',
  'professionalProfile.medicalCardFront',
  'professionalProfile.medicalCardBack'
].join(' ');

export async function ensureAuthIndexes() {
  await Promise.all([
    User.createIndexes(),
    Session.createIndexes(),
    AuthToken.createIndexes(),
    DeletedAccount.createIndexes(),
    AuditEvent.createIndexes()
  ]);
  const indexes = await User.collection.indexes();
  if (indexes.some(({ name }) => name === 'single_admin_bootstrap')) {
    await User.collection.dropIndex('single_admin_bootstrap');
  }
}

export function createAuthRepository() {
  return {
    findDeletedAccountByEmail(email) {
      return DeletedAccount.findOne({ email }).lean();
    },
    findDeletedAccountByGoogleSubject(googleSubject) {
      return DeletedAccount.findOne({ googleSubject }).lean();
    },
    createUser(data) {
      return User.create(data);
    },
    findUserByEmail(email, includePassword = false) {
      const query = User.findOne({ email }).populate('adminRoleId');
      return includePassword ? query.select('+passwordHash') : query;
    },
    findUserByGoogleSubject(googleSubject) {
      return User.findOne({ googleSubject }).select('+googleSubject').populate('adminRoleId');
    },
    linkGoogleIdentity(userId, googleSubject, emailVerifiedAt) {
      return User.findOneAndUpdate({
        _id: userId,
        role: 'parent',
        $or: [
          { googleSubject: { $exists: false } },
          { googleSubject: null },
          { googleSubject }
        ]
      }, {
        $set: { googleSubject, emailVerifiedAt }
      }, { new: true, runValidators: true }).populate('adminRoleId');
    },
    findUserById(id) {
      return User.findById(id).populate('adminRoleId');
    },
    approvePendingParent(userId) {
      return User.findOneAndUpdate({
        _id: userId,
        role: 'parent',
        approvalStatus: 'pending'
      }, {
        $set: { approvalStatus: 'approved' }
      }, { new: true, runValidators: true }).populate('adminRoleId');
    },
    listParentAccounts() {
      return User.find({ role: 'parent' })
        .sort({ createdAt: -1 })
        .limit(100)
        .select('_id email accountStatus approvalStatus parentProfile createdAt')
        .lean();
    },
    acquireChildManagementLock(userId, token, expiresAt, now) {
      return User.findOneAndUpdate({
        _id: userId,
        role: 'parent',
        $or: [
          { 'childManagementLock.expiresAt': { $exists: false } },
          { 'childManagementLock.expiresAt': null },
          { 'childManagementLock.expiresAt': { $lte: now } }
        ]
      }, {
        $set: { childManagementLock: { token, expiresAt } }
      }, { new: true }).select('_id').lean();
    },
    releaseChildManagementLock(userId, token) {
      return User.updateOne({
        _id: userId,
        'childManagementLock.token': token
      }, { $unset: { childManagementLock: 1 } });
    },
    findAdministrator() {
      return User.findOne({ role: 'admin', accountStatus: 'active', emailVerifiedAt: { $ne: null } })
        .select('_id email');
    },
    listActiveAdministrators() {
      return User.find({ role: 'admin', accountStatus: 'active', emailVerifiedAt: { $ne: null } })
        .select('_id email');
    },
    listPublicSpecialists() {
      return User.find({
        role: 'specialist',
        approvalStatus: 'approved',
        accountStatus: 'active',
        emailVerifiedAt: { $ne: null },
        'professionalProfile.publicListing': true,
        'professionalProfile.displayName': { $type: 'string', $ne: '' },
        'professionalProfile.specialty': { $type: 'string', $ne: '' },
        'professionalProfile.credentials': { $type: 'string', $ne: '' },
        'professionalProfile.bio': { $type: 'string', $ne: '' },
        'professionalProfile.profilePhoto.storageName': { $type: 'string' },
        'professionalProfile.medicalCardFront.storageName': { $type: 'string' },
        'professionalProfile.medicalCardBack.storageName': { $type: 'string' }
      }).select(PUBLIC_SPECIALIST_PROJECTION);
    },
    createAuthToken(data) {
      return AuthToken.create(data);
    },
    consumeAuthToken(tokenHash, purpose, now) {
      return AuthToken.findOneAndDelete({ tokenHash, purpose, expiresAt: { $gt: now } });
    },
    findAuthTokenByHash(tokenHash, purposes, now) {
      return AuthToken.findOne({
        tokenHash,
        purpose: { $in: purposes },
        expiresAt: { $gt: now }
      });
    },
    deleteAuthTokens(userId, purpose) {
      return AuthToken.deleteMany({ userId, ...(purpose ? { purpose } : {}) });
    },
    createSession(data) {
      return Session.create(data);
    },
    findSession(tokenHash, now) {
      return Session.findOne({ tokenHash, expiresAt: { $gt: now } });
    },
    deleteSession(tokenHash) {
      return Session.deleteOne({ tokenHash });
    },
    deleteSessions(userId) {
      return Session.deleteMany({ userId });
    },
    createAuditEvent(data) {
      return AuditEvent.create(data);
    },
    listManagedAccounts() {
      return User.find({ role: { $in: ['parent', 'specialist'] } })
        .sort({ createdAt: -1 })
        .limit(100)
        .select('email role emailVerifiedAt approvalStatus accountStatus parentProfile professionalProfile createdAt');
    },
    listAdministrators() {
      return User.find({ role: 'admin' })
        .sort({ createdAt: 1 })
        .populate('adminRoleId')
        .select('email role adminRoleId emailVerifiedAt approvalStatus accountStatus createdAt');
    },
    countAdministrators() {
      return User.countDocuments({ role: 'admin' });
    },
    countExistingEmail(email) {
      return User.exists({ email });
    },
    deleteAdministrator(userId) {
      return User.findOneAndDelete({ _id: userId, role: 'admin' });
    },
    deletePendingAccount(userId) {
      return User.findOneAndDelete({
        _id: userId,
        role: 'specialist',
        approvalStatus: 'pending'
      });
    },
    updateApprovalStatus(userId, approvalStatus) {
      return User.findOneAndUpdate(
        { _id: userId, role: 'specialist' },
        { $set: { approvalStatus } },
        { new: true, runValidators: true }
      );
    },
    updateSpecialistProfile(userId, profile) {
      return User.findOneAndUpdate(
        { _id: userId, role: 'specialist' },
        { $set: Object.fromEntries(
          Object.entries(profile).map(([key, value]) => [`professionalProfile.${key}`, value])
        ) },
        { new: true, runValidators: true }
      );
    },
    updateParentProfile(userId, profile) {
      return User.findOneAndUpdate(
        { _id: userId, role: 'parent' },
        { $set: Object.fromEntries(
          Object.entries(profile).map(([key, value]) => [`parentProfile.${key}`, value])
        ) },
        { new: true, runValidators: true }
      );
    },
    updateAdministratorProfile(userId, profile) {
      return User.findOneAndUpdate(
        { _id: userId, role: 'admin' },
        { $set: Object.fromEntries(
          Object.entries(profile).map(([key, value]) => [`adminProfile.${key}`, value])
        ) },
        { new: true, runValidators: true }
      );
    },
    async updateSpecialistDocuments(userId, documents) {
      const current = await User.findOne({ _id: userId, role: 'specialist' })
        .select('professionalProfile.profilePhoto professionalProfile.medicalCardFront professionalProfile.medicalCardBack');
      if (!current) return null;
      const previous = {
        profilePhoto: current.professionalProfile?.profilePhoto,
        medicalCardFront: current.professionalProfile?.medicalCardFront,
        medicalCardBack: current.professionalProfile?.medicalCardBack
      };
      const updated = await User.findOneAndUpdate(
        { _id: userId, role: 'specialist' },
        { $set: Object.fromEntries(
          Object.entries(documents).map(([key, value]) => [`professionalProfile.${key}`, value])
        ) },
        { new: true, runValidators: true }
      );
      return updated ? { user: updated, previous } : null;
    },
    updateAccountStatus(userId, accountStatus) {
      return User.findOneAndUpdate(
        { _id: userId, role: { $in: ['parent', 'specialist'] } },
        { $set: { accountStatus } },
        { new: true, runValidators: true }
      );
    },
    updateUserPassword(userId, passwordHash) {
      return User.updateOne({ _id: userId }, { $set: { passwordHash } });
    },
    verifyUserEmail(userId, verifiedAt) {
      return User.findOneAndUpdate(
        { _id: userId, emailVerifiedAt: null },
        { $set: { emailVerifiedAt: verifiedAt } },
        { new: true }
      );
    },
    deleteUnverifiedUser(userId) {
      return User.deleteOne({ _id: userId, emailVerifiedAt: null });
    }
  };
}
