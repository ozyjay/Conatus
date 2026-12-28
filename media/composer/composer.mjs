import { validResponseLength } from '../response-length.cjs';
import { automaticDraftKey } from '../assessment/automatic-draft-key.mjs';

/** @typedef {import('../assessment/assessment.mjs').Advice} Advice */
/** @typedef {import('../assessment/assessment.mjs').ResponseLength} ResponseLength */
/** @typedef {{id?:string, name?:string, defaultEffort:string, efforts:string[]}} Model */
/** @typedef {{mode:string, model:Model, draft:string, modelOverride?:boolean, candidateModels?:Model[]}} Draft */

export class Composer {
  draft = '';
  /** @type {ResponseLength | undefined} */
  draftResponseLength;
  /** @type {{url:string, size:number}[]} */
  images = [];
  /** @type {Advice | null} */
  advice = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  pendingAssessment;
  assessmentState = 'idle';
  revision = 0;
  effortRevision = 0;
  /** @type {{id:string} | undefined} */
  correction;
  /** @type {{requestId:number, turn:{mode:string, draft:string, effort:string, modelId?:string, baseModelId?:string, responseLength?:ResponseLength},
   *   images:{url:string, size:number}[], attachmentId?:string, correction?:{id:string}, revision:number, effortRevision:number} | undefined} */
  pendingSubmission;

  /**
   * @param {{mode:string, model:Model, delay?:number, trigger?:string, onChange:()=>void,
   *   canAssess?:()=>boolean, assess:(context:Draft, signal:AbortSignal)=>Advice | null | undefined | Promise<Advice | null>}} options
   */
  constructor({ mode, model, assess, canAssess = () => true, onChange, delay = 450, trigger = 'automatic' }) {
    this.mode = mode;
    this.baseModel = model;
    /** @type {Model | undefined} */
    this.draftModel = undefined;
    /** @type {Model[]} */
    this.candidateModels = [];
    this.effort = model.defaultEffort;
    this.preferredEffort = this.effort;
    this.assess = assess;
    this.canAssess = canAssess;
    this.onChange = onChange;
    this.delay = delay;
    this.assessmentTrigger = trigger;
  }

  get model() { return this.draftModel ?? this.baseModel; }

  /** @param {string} mode @param {Model} model @param {Model[]} [candidateModels] */
  setContext(mode, model, effort = this.preferredEffort, candidateModels = []) {
    if (mode !== this.mode) this.correction = undefined;
    this.mode = mode;
    this.baseModel = model;
    this.draftResponseLength = undefined;
    this.draftModel = undefined;
    this.candidateModels = candidateModels;
    this.effort = model.efforts.includes(effort) ? effort : model.defaultEffort;
    this.preferredEffort = this.effort;
    this.revision++;
    this.scheduleAssessment();
  }

  /** Update capabilities while retaining a draft selection for review if it becomes unavailable.
   * @param {Model[]} models
   * @param {Model} [baseModel]
   */
  updateModels(models, baseModel = this.baseModel) {
    this.baseModel = baseModel;
    this.candidateModels = models;
    if (this.draftModel) this.draftModel = this.findModel(this.draftModel.id) ?? this.draftModel;
    this.scheduleAssessment();
  }

  /** @param {string | undefined} id */
  findModel(id) {
    return id === this.baseModel.id ? this.baseModel : this.candidateModels.find(model => model.id === id);
  }

  /** @param {Advice | null} advice */
  recommendedModel(advice) {
    return this.findModel(advice?.modelId ?? this.assessmentModel.id);
  }

  get assessmentModel() { return this.findModel(this.model.id) ?? this.baseModel; }

  /** @param {string} draft */
  edit(draft) {
    const previous = this.draft;
    this.draft = draft;
    this.draftResponseLength = undefined;
    this.revision++;
    if (this.assessmentTrigger === 'automatic' &&
        (draft.length > 4000) === (previous.length > 4000) &&
        (draft.length > 32000) === (previous.length > 32000) &&
        automaticDraftKey(draft) === automaticDraftKey(previous)) {
      this.onChange();
      return;
    }
    this.scheduleAssessment();
  }

  /** @param {string} trigger */
  configureAssessment(trigger, delay = this.delay) {
    this.assessmentTrigger = trigger;
    this.delay = delay;
    this.scheduleAssessment();
  }

  /** @param {string} effort */
  restorePreferredEffort(effort) {
    const preferred = this.baseModel.efforts.includes(effort) ? effort : this.baseModel.defaultEffort;
    if (!this.draftModel && !this.applied && this.effort === this.preferredEffort) this.effort = preferred;
    this.preferredEffort = preferred;
  }

  /** @param {string} effort */
  select(effort) {
    if (!this.model.efforts.includes(effort)) return;
    this.applied = false;
    this.effortRevision++;
    this.effort = effort;
    if (!this.draftModel) this.preferredEffort = effort;
    this.onChange();
  }

  /** @param {Advice | null} advice */
  apply(advice) {
    if (advice !== this.advice || !advice?.effort) return false;
    const model = this.recommendedModel(advice);
    if (!model?.efforts.includes(advice.effort)) {
      this.scheduleAssessment();
      return false;
    }
    this.applied = true;
    this.effortRevision++;
    this.draftModel = model.id !== this.baseModel.id ? model : undefined;
    this.effort = advice.effort;
    this.onChange();
    return true;
  }

  /** @param {Advice | null} advice */
  applyResponseLength(advice) {
    if (this.mode !== 'chat' || this.pendingSubmission || advice !== this.advice ||
        !advice?.responseLength || !validResponseLength(advice.responseLength)) return false;
    this.draftResponseLength = advice.responseLength;
    this.onChange();
    return true;
  }

  resetResponseLength() {
    this.draftResponseLength = undefined;
    this.onChange();
  }

  /** @param {string | undefined} id */
  setCorrection(id) {
    // Re-linking the same task is a new selection, even while Send is pending.
    this.correction = id ? { id } : undefined;
    this.scheduleAssessment();
  }

  /** @param {{url:string, size:number}[]} images */
  setImages(images) {
    this.images = images;
    this.draftResponseLength = undefined;
    this.scheduleAssessment();
  }

  /** @param {number} requestId @param {{draft:string, attachmentId?:string}} [submission] */
  prepareSubmission(requestId, { draft, attachmentId } = { draft: this.draft }) {
    if (this.pendingSubmission || (!this.draft.trim() && !this.images.length)) return null;
    const turn = { mode: this.mode, draft, effort: this.effort, ...(this.model.id !== undefined && {modelId:this.model.id}),
      ...(this.draftModel && {baseModelId:this.baseModel.id}),
      ...(this.mode === 'chat' && this.draftResponseLength && {responseLength:this.draftResponseLength}) };
    this.pendingSubmission = {
      requestId, turn, attachmentId, images: this.images, correction: this.correction,
      revision: this.revision, effortRevision: this.effortRevision,
    };
    return this.pendingSubmission;
  }

  /** @param {boolean} accepted */
  finishSubmission(accepted, attachmentConsumed = false) {
    const submission = this.pendingSubmission;
    this.pendingSubmission = undefined;
    if (!submission || !accepted) return;

    const { revision, effortRevision, correction } = submission;
    this.draftResponseLength = undefined;
    this.images = this.images.filter(image => !submission.images.includes(image));
    const correctionConsumed = !!correction && correction === this.correction;
    if (correctionConsumed) this.correction = undefined;
    const restoreModel = !!this.draftModel && effortRevision === this.effortRevision;
    if (effortRevision === this.effortRevision) {
      this.draftModel = undefined;
      this.effort = this.baseModel.efforts.includes(this.preferredEffort) ? this.preferredEffort : this.baseModel.defaultEffort;
    }
    if (revision === this.revision) this.edit('');
    else if (restoreModel || correctionConsumed || attachmentConsumed) this.scheduleAssessment();
    else this.onChange();
  }

  scheduleAssessment() {
    clearTimeout(this.pendingAssessment);
    this.pendingAssessment = undefined;
    this.assessmentController?.abort();
    this.assessmentController = null;
    this.applied = false;
    this.advice = null;
    this.assessmentState = 'idle';
    if (this.assessmentTrigger === 'automatic' && this.draft.trim() && !this.images.length) {
      this.pendingAssessment = setTimeout(() => void this.checkDraft(), this.delay);
    }
    this.onChange();
  }

  async checkDraft() {
    if (!this.draft.trim() || this.images.length || this.assessmentState === 'checking' || this.advice || !this.canAssess()) return;
    clearTimeout(this.pendingAssessment);
    this.pendingAssessment = undefined;
    const controller = new AbortController();
    this.assessmentController = controller;
    this.assessmentState = 'checking';
    this.onChange();
    const model = this.assessmentModel;
    const context = { draft: this.draft, mode: this.mode, model, modelOverride: model.id !== this.baseModel.id,
      candidateModels: this.candidateModels };
    let advice;
    try {
      advice = await this.assess(context, controller.signal);
    } catch {
      // Assessment is optional. A failure leaves the composer available.
    }
    if (controller.signal.aborted) return;
    this.assessmentController = null;
    if (advice?.question) this.advice = advice;
    else if (advice?.effort && this.recommendedModel(advice)?.efforts.includes(advice.effort)) {
      this.advice = advice.modelId || !model.id ? advice : {...advice, modelId:model.id};
    } else if (this.mode === 'chat' && advice?.responseLength && !advice.effort &&
        validResponseLength(advice.responseLength)) this.advice = advice;
    this.assessmentState = this.advice ? 'ready' : 'noAdvice';
    this.onChange();
    return this.advice;
  }
}
