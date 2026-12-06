import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createServer } from 'node:http';
import express from 'express';
import { createSpecialistRouter } from '../src/routes/specialist.js';

test('specialist learning journey includes consented learning-path summaries', async () => {
  let learningOverviewRequest;
  const app = express();
  app.use('/specialist', createSpecialistRouter({
    authenticationMiddleware(request, _response, next) {
      request.authenticated = {
        user: {
          _id: 'specialist-id',
          role: 'specialist',
          emailVerifiedAt: new Date(),
          accountStatus: 'active',
          approvalStatus: 'approved'
        }
      };
      next();
    },
    appointmentService: {
      async assertSpecialistAssignedChild() {
        return { parentUserId: 'parent-id' };
      }
    },
    gamificationService: {
      async getSpecialistChildJourney() {
        return { levels: [], attemptCount: 0 };
      }
    },
    learningPathService: {
      async getChildLearningOverview(...args) {
        learningOverviewRequest = args;
        return {
          paths: [{
            key: 'listening-path',
            status: 'completed',
            summary: { completedActivities: 4, totalActivities: 4 },
            activities: [{ gameId: 'private-detail' }]
          }]
        };
      }
    }
  }));
  const server = createServer(app);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/specialist/children/507f1f77bcf86cd799439011/learning-journey`
    );
    const result = await response.json();

    assert.equal(response.status, 200);
    assert.deepEqual(result.learningProgress.paths, [{
      key: 'listening-path',
      status: 'completed',
      summary: { completedActivities: 4, totalActivities: 4 }
    }]);
    assert.deepEqual(learningOverviewRequest, [
      'parent-id',
      '507f1f77bcf86cd799439011',
      { requireActiveSubscription: false }
    ]);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
