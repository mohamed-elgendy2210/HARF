import { Router } from 'express';
import {
  requireAuthentication,
  requireApprovedAccount,
  requireCsrf,
  requireRole
} from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { specialistAvailabilitySchema } from '../validation/appointments.js';
import { gamificationChildParamsSchema } from '../validation/gamification.js';

export function createSpecialistRouter({
  authenticationMiddleware,
  appointmentService,
  gamificationService,
  learningPathService
}) {
  const router = Router();
  router.use(authenticationMiddleware, requireAuthentication, requireApprovedAccount, requireRole('specialist'));

  router.get('/availability', async (request, response) => {
    const availability = await appointmentService.getSpecialistAvailability(request.authenticated.user._id);
    response.json({ availability });
  });

  if (gamificationService) {
    router.get('/children/:childId/learning-journey', validate(gamificationChildParamsSchema, 'params'), async (request, response) => {
      response.set('Cache-Control', 'private, no-store');
      const assignment = await appointmentService.assertSpecialistAssignedChild(
        request.authenticated.user._id,
        request.params.childId
      );
      const journey = await gamificationService.getSpecialistChildJourney(request.params.childId);
      let learningProgress = null;
      if (learningPathService) {
        try {
          const overview = await learningPathService.getChildLearningOverview(
            String(assignment.parentUserId),
            request.params.childId,
            { requireActiveSubscription: false }
          );
          learningProgress = {
            paths: overview.paths.map(({ key, status, summary }) => ({ key, status, summary }))
          };
        } catch (error) {
          if (!['LEARNING_CONSENT_REQUIRED', 'CHILD_PROFILE_ARCHIVED'].includes(error.code)) throw error;
        }
      }
      response.json({ ...journey, learningProgress });
    });
  }

  router.put('/availability', requireCsrf, validate(specialistAvailabilitySchema), async (request, response) => {
    const availability = await appointmentService.updateSpecialistAvailability(
      request.authenticated.user,
      request.body
    );
    response.json({ availability });
  });

  return router;
}
