import { AppError } from '../middleware/errors.js';

export class AccountDeletionService {
  constructor({
    repository,
    specialistDocumentService,
    subscriptionReceiptService,
    sessionPaymentReceiptService
  }) {
    this.repository = repository;
    this.specialistDocumentService = specialistDocumentService;
    this.subscriptionReceiptService = subscriptionReceiptService;
    this.sessionPaymentReceiptService = sessionPaymentReceiptService;
  }

  async deleteAccountWithToken(input) {
    const artifacts = await this.repository.getAccountDeletionArtifacts(input.targetId);
    if (artifacts.target.role === 'specialist' && artifacts.specialistDocuments) {
      if (!this.specialistDocumentService) {
        throw new AppError(503, 'ACCOUNT_DATA_CLEANUP_UNAVAILABLE', 'تعذر حذف الملفات المهنية بأمان. حاول مرة أخرى لاحقًا.');
      }
    }
    if (artifacts.subscriptionReceipts.length && !this.subscriptionReceiptService) {
      throw new AppError(503, 'ACCOUNT_DATA_CLEANUP_UNAVAILABLE', 'تعذر حذف مرفقات الدفع بأمان. حاول مرة أخرى لاحقًا.');
    }
    if (artifacts.sessionReceipts.length && !this.sessionPaymentReceiptService) {
      throw new AppError(503, 'ACCOUNT_DATA_CLEANUP_UNAVAILABLE', 'تعذر حذف مرفقات الدفع بأمان. حاول مرة أخرى لاحقًا.');
    }

    const cleanup = [];
    if (artifacts.target.role === 'specialist') {
      cleanup.push(this.specialistDocumentService.remove(artifacts.specialistDocuments));
    }
    cleanup.push(...artifacts.subscriptionReceipts.map((receipt) => (
      this.subscriptionReceiptService.remove(receipt)
    )));
    cleanup.push(...artifacts.sessionReceipts.map((receipt) => (
      this.sessionPaymentReceiptService.remove(receipt)
    )));
    const results = await Promise.allSettled(cleanup);
    const failedCleanup = results.find(({ status }) => status === 'rejected');
    if (failedCleanup) throw failedCleanup.reason;

    return this.repository.deleteAccountWithToken(input);
  }
}
