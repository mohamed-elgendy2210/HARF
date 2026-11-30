import { GameDefinition } from '../models/GameDefinition.js';
import { GameSetting } from '../models/GameSetting.js';
import { GameVersion } from '../models/GameVersion.js';
import { MediaAsset } from '../models/MediaAsset.js';
import { PlatformSettings } from '../models/PlatformSettings.js';
import { LearningLevel } from '../models/LearningLevel.js';
import { RewardDefinition } from '../models/RewardDefinition.js';
import { getGame } from '../games/catalog.js';

const BUILT_IN_GAME_IDS = ['first-letter-trial', 'word-sounds', 'word-match', 'matching-pairs', 'animal-sounds'];

export async function ensureGameLibraryIndexes() {
  await Promise.all([
    GameDefinition.createIndexes(),
    GameVersion.createIndexes(),
    GameSetting.createIndexes(),
    MediaAsset.createIndexes(),
    LearningLevel.createIndexes(),
    RewardDefinition.createIndexes()
  ]);
}

export async function seedGameLibrary() {
  for (const gameId of BUILT_IN_GAME_IDS) {
    const builtIn = getGame(gameId);
    const content = {
      template: builtIn.template ?? 'multiple-choice',
      title: builtIn.title,
      description: builtIn.description,
      companion: builtIn.companion,
      companionAnimal: builtIn.companionAnimal,
      instructions: builtIn.instructions,
      questions: builtIn.questions,
      assetAssignments: []
    };
    const definition = await GameDefinition.findOneAndUpdate(
      { gameId },
      {
        $setOnInsert: {
          gameId,
          template: builtIn.template ?? 'multiple-choice',
          draftContent: content,
          draftAssetIds: [],
          status: 'published',
          publishedVersion: 1
        }
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    if (definition.publishedVersion > 0) {
      await GameVersion.updateOne(
        { gameId, version: 1 },
        {
          $setOnInsert: {
            gameId,
            version: 1,
            content: definition.draftContent,
            assetIds: definition.draftAssetIds,
            publishedBy: definition.createdBy,
            publishedAt: definition.createdAt ?? new Date()
          }
        },
        { upsert: true }
      );
    }
  }
  await GameSetting.updateOne(
    { key: 'trialGameId' },
    { $setOnInsert: { key: 'trialGameId', value: 'first-letter-trial' } },
    { upsert: true }
  );
  const legacyTrial = await GameSetting.findOne({ key: 'trialGameId' }).lean();
  const existingTrials = await GameSetting.findOne({ key: 'trialGameIds' }).lean();
  if (!existingTrials) {
    const publishedGames = await GameDefinition.find({
      status: 'published',
      publishedVersion: { $gt: 0 }
    }).select('gameId').sort({ gameId: 1 }).lean();
    const selected = [...new Set([
      legacyTrial?.value,
      ...publishedGames.map(({ gameId }) => gameId)
    ].filter(Boolean))].slice(0, 4);
    await GameSetting.create({ key: 'trialGameIds', value: selected });
  }
}

export function createGameLibraryRepository() {
  return {
    listDefinitions() {
      return GameDefinition.find({}).sort({ updatedAt: -1, gameId: 1 }).lean();
    },
    listPublishedDefinitionsByIds(gameIds) {
      return GameDefinition.find({
        gameId: { $in: gameIds },
        status: 'published',
        publishedVersion: { $gt: 0 }
      }).select('gameId publishedVersion').lean();
    },
    listVersionsForDefinitions(definitions) {
      if (!definitions.length) return [];
      return GameVersion.find({
        $or: definitions.map(({ gameId, publishedVersion }) => ({
          gameId,
          version: publishedVersion
        }))
      }).select('gameId version content').lean();
    },
    findDefinition(gameId) {
      return GameDefinition.findOne({ gameId }).lean();
    },
    createDefinition(data) {
      return GameDefinition.create(data);
    },
    updateDefinition(gameId, updates) {
      return GameDefinition.findOneAndUpdate(
        { gameId },
        { $set: updates },
        { new: true, runValidators: true }
      ).lean();
    },
    createVersion(data) {
      return GameVersion.create(data);
    },
    findVersion(gameId, version) {
      return GameVersion.findOne({ gameId, version }).lean();
    },
    async listPublishedVersions() {
      const [definitions, levelAssets, rewardAssets] = await Promise.all([
        GameDefinition.find({ status: 'published', publishedVersion: { $gt: 0 } })
          .select('gameId').lean(),
        LearningLevel.find({ active: true, coverImageAssetId: { $ne: null } })
          .distinct('coverImageAssetId'),
        RewardDefinition.find({ active: true, imageAssetId: { $ne: null } })
          .distinct('imageAssetId')
      ]);
      const gameIds = definitions.map(({ gameId }) => gameId);
      const versions = gameIds.length
        ? await GameVersion.find({ gameId: { $in: gameIds } }).select('assetIds').lean()
        : [];
      return [
        ...versions,
        ...(levelAssets.length ? [{ assetIds: levelAssets.map(String) }] : []),
        ...(rewardAssets.length ? [{ assetIds: rewardAssets.map(String) }] : [])
      ];
    },
    getSetting(key) {
      return GameSetting.findOne({ key }).lean();
    },
    setSetting(key, value, updatedBy) {
      return GameSetting.findOneAndUpdate(
        { key },
        { $set: { value, updatedBy } },
        { upsert: true, new: true, runValidators: true }
      ).lean();
    },
    listAssets() {
      return MediaAsset.find({}).sort({ createdAt: -1, _id: -1 }).lean();
    },
    findAssetsByIds(assetIds) {
      return MediaAsset.find({ _id: { $in: assetIds } }).lean();
    },
    findAsset(assetId) {
      return MediaAsset.findById(assetId).lean();
    },
    findAssetByStorageName(storageName) {
      return MediaAsset.findOne({ storageName }).lean();
    },
    createAsset(data) {
      return MediaAsset.create(data);
    },
    updateAsset(assetId, updates) {
      return MediaAsset.findByIdAndUpdate(
        assetId,
        { $set: updates },
        { new: true, runValidators: true }
      ).lean();
    },
    async isAssetReferenced(assetId) {
      const [draftReference, versionReference, platformReference, levelReference, rewardReference] = await Promise.all([
        GameDefinition.exists({ draftAssetIds: assetId }),
        GameVersion.exists({ assetIds: assetId }),
        PlatformSettings.exists({
          $or: [
            { logoAssetId: assetId },
            { specialistPlaceholderAssetId: assetId },
            { heroImageAssetIds: assetId }
          ]
        }),
        LearningLevel.exists({ coverImageAssetId: assetId }),
        RewardDefinition.exists({ imageAssetId: assetId })
      ]);
      return Boolean(draftReference || versionReference || platformReference || levelReference || rewardReference);
    },
    async listAssetUsage(assetId) {
      const [definitions, versions, platformSettings] = await Promise.all([
        GameDefinition.find({ draftAssetIds: assetId }).select('gameId draftContent').lean(),
        GameVersion.find({ assetIds: assetId }).select('gameId version content').lean(),
        PlatformSettings.find({
          $or: [
            { logoAssetId: assetId },
            { specialistPlaceholderAssetId: assetId },
            { heroImageAssetIds: assetId }
          ]
        }).select('logoAssetId specialistPlaceholderAssetId heroImageAssetIds').lean()
      ]);
      const uses = [];
      const addContentUses = (gameId, title, source, version, content) => {
        for (const [questionIndex, question] of content.questions.entries()) {
          if (question.promptImageAssetId === assetId) {
            uses.push({ gameId, title, source, version, location: `السؤال ${questionIndex + 1} · صورة السؤال` });
          }
          if (question.promptAudioAssetId === assetId) {
            uses.push({ gameId, title, source, version, location: `السؤال ${questionIndex + 1} · الصوت` });
          }
          for (const [optionIndex, optionAssetId] of (question.optionImageAssetIds ?? []).entries()) {
            if (optionAssetId === assetId) {
              uses.push({ gameId, title, source, version, location: `السؤال ${questionIndex + 1} · صورة الاختيار ${optionIndex + 1}` });
            }
          }
        }
        for (const assignment of content.assetAssignments ?? []) {
          if (assignment.assetId === assetId) {
            uses.push({ gameId, title, source, version, location: `حدث ${assignment.event}` });
          }
        }
        if (content.spatial) {
          if (content.spatial.scene?.backgroundAssetId === assetId) {
            uses.push({ gameId, title, source, version, location: 'خلفية المشهد المكاني' });
          }
          content.spatial.scene?.objects?.forEach((item, index) => {
            if (item.assetId === assetId) {
              uses.push({ gameId, title, source, version, location: `عنصر المشهد ${index + 1}` });
            }
          });
          content.spatial.steps?.forEach((step, index) => {
            if (step.instructionAudioAssetId === assetId) {
              uses.push({ gameId, title, source, version, location: `صوت التعليمة ${index + 1}` });
            }
          });
        }
      };
      definitions.forEach(({ gameId, draftContent }) => {
        addContentUses(gameId, draftContent.title, 'مسودة', null, draftContent);
      });
      versions.forEach(({ gameId, version, content }) => {
        addContentUses(gameId, content.title, 'نسخة منشورة', version, content);
      });
      platformSettings.forEach((settings) => {
        if (String(settings.logoAssetId) === String(assetId)) {
          uses.push({
            gameId: 'platform-settings',
            title: 'هوية المنصة',
            source: 'إعدادات المنصة',
            version: null,
            location: 'شعار المنصة'
          });
        }
        if (String(settings.specialistPlaceholderAssetId) === String(assetId)) {
          uses.push({
            gameId: 'platform-settings',
            title: 'دليل الأخصائيين',
            source: 'إعدادات المنصة',
            version: null,
            location: 'صورة بديل الأخصائيين'
          });
        }
        if ((settings.heroImageAssetIds ?? []).some((id) => String(id) === String(assetId))) {
          uses.push({
            gameId: 'platform-settings',
            title: 'الصفحة الرئيسية',
            source: 'إعدادات المنصة',
            version: null,
            location: 'صور المقدمة'
          });
        }
      });
      const [levels, rewards] = await Promise.all([
        LearningLevel.find({ coverImageAssetId: assetId }).select('title learningPathKey').lean(),
        RewardDefinition.find({ imageAssetId: assetId }).select('name type').lean()
      ]);
      levels.forEach(({ title, learningPathKey }) => {
        uses.push({
          gameId: learningPathKey,
          title,
          source: 'مستوى تعلّم',
          version: null,
          location: 'صورة غلاف المستوى'
        });
      });
      rewards.forEach(({ name, type }) => {
        uses.push({
          gameId: type,
          title: name,
          source: 'مكافأة',
          version: null,
          location: 'صورة المكافأة'
        });
      });
      return uses;
    },
    async removeAssetReferences(assetId) {
      const clearReference = (value) => ({
        $cond: [{ $eq: [value, assetId] }, null, value]
      });
      await GameDefinition.updateMany(
        { draftAssetIds: assetId },
        [{
          $set: {
            draftAssetIds: {
              $filter: {
                input: '$draftAssetIds',
                as: 'draftAssetId',
                cond: { $ne: ['$$draftAssetId', assetId] }
              }
            },
            draftContent: {
              $mergeObjects: ['$draftContent', {
                questions: {
                  $map: {
                    input: { $ifNull: ['$draftContent.questions', []] },
                    as: 'question',
                    in: {
                      $mergeObjects: ['$$question', {
                        promptImageAssetId: clearReference('$$question.promptImageAssetId'),
                        promptAudioAssetId: clearReference('$$question.promptAudioAssetId'),
                        optionImageAssetIds: {
                          $cond: [
                            { $isArray: '$$question.optionImageAssetIds' },
                            {
                              $map: {
                                input: '$$question.optionImageAssetIds',
                                as: 'assetId',
                                in: clearReference('$$assetId')
                              }
                            },
                            '$$REMOVE'
                          ]
                        }
                      }]
                    }
                  }
                },
                assetAssignments: {
                  $filter: {
                    input: { $ifNull: ['$draftContent.assetAssignments', []] },
                    as: 'assignment',
                    cond: { $ne: ['$$assignment.assetId', assetId] }
                  }
                },
                companionAnimalImageAssetId: {
                  $cond: [
                    { $eq: [{ $type: '$draftContent.companionAnimalImageAssetId' }, 'missing'] },
                    '$$REMOVE',
                    clearReference('$draftContent.companionAnimalImageAssetId')
                  ]
                },
                pairs: {
                  $cond: [
                    { $isArray: '$draftContent.pairs' },
                    {
                      $map: {
                        input: '$draftContent.pairs',
                        as: 'pair',
                        in: {
                          $mergeObjects: ['$$pair', {
                            imageAssetId: clearReference('$$pair.imageAssetId')
                          }]
                        }
                      }
                    },
                    '$$REMOVE'
                  ]
                },
                spatial: {
                  $cond: [
                    { $eq: [{ $type: '$draftContent.spatial' }, 'missing'] },
                    '$$REMOVE',
                    {
                      $mergeObjects: ['$draftContent.spatial', {
                        scene: {
                          $mergeObjects: ['$draftContent.spatial.scene', {
                            backgroundAssetId: clearReference('$draftContent.spatial.scene.backgroundAssetId'),
                            objects: {
                              $map: {
                                input: { $ifNull: ['$draftContent.spatial.scene.objects', []] },
                                as: 'object',
                                in: {
                                  $mergeObjects: ['$$object', {
                                    assetId: clearReference('$$object.assetId')
                                  }]
                                }
                              }
                            }
                          }]
                        },
                        steps: {
                          $map: {
                            input: { $ifNull: ['$draftContent.spatial.steps', []] },
                            as: 'step',
                            in: {
                              $mergeObjects: ['$$step', {
                                instructionAudioAssetId: clearReference('$$step.instructionAudioAssetId')
                              }]
                            }
                          }
                        }
                      }]
                    }
                  ]
                }
              }]
            }
          }
        }]
      );
      await Promise.all([
        PlatformSettings.updateMany(
          { logoAssetId: assetId },
          { $set: { logoAssetId: null } }
        ),
        PlatformSettings.updateMany(
          { specialistPlaceholderAssetId: assetId },
          { $set: { specialistPlaceholderAssetId: null } }
        ),
        PlatformSettings.updateMany(
          { heroImageAssetIds: assetId },
          { $pull: { heroImageAssetIds: assetId } }
        ),
        LearningLevel.updateMany(
          { coverImageAssetId: assetId },
          { $set: { coverImageAssetId: null } }
        ),
        RewardDefinition.updateMany(
          { imageAssetId: assetId },
          { $set: { imageAssetId: null } }
        )
      ]);
    },
    deleteAsset(assetId) {
      return MediaAsset.findByIdAndDelete(assetId);
    },
    findActivePublicAsset(assetId) {
      return MediaAsset.findOne({ _id: assetId, active: true }).lean();
    }
  };
}
