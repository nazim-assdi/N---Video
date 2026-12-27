import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canConnectSockets,
  createsCycle,
  exportWorkflowToJson,
  getTopologicalOrder,
  importWorkflowFromJson,
  STARTER_WORKFLOWS,
} from './workflowEngine';
import {
  buildLocalEnhancedPrompt,
  hashStringToSeed,
  parsePromptScene,
} from './promptParser';

test('topological sort orders dependencies before dependents', () => {
  const wf = STARTER_WORKFLOWS[0];
  const { order, hasCycle } = getTopologicalOrder(wf.nodes, wf.edges);
  assert.equal(hasCycle, false);
  assert.equal(order.length, wf.nodes.length);
  assert.ok(order.indexOf('n_prompt_1') < order.indexOf('n_synth_1'));
  assert.ok(order.indexOf('n_model_1') < order.indexOf('n_synth_1'));
  assert.ok(order.indexOf('n_synth_1') < order.indexOf('n_grade_1'));
  assert.ok(order.indexOf('n_grade_1') < order.indexOf('n_out_1'));
});

test('cycle detection prevents circular workflow graphs', () => {
  const wf = STARTER_WORKFLOWS[0];
  assert.equal(createsCycle(wf.edges, wf.nodes, 'n_out_1', 'n_synth_1'), true);
  assert.equal(createsCycle(wf.edges, wf.nodes, 'n_prompt_1', 'n_out_1'), false);
});

test('socket compatibility enforces matching port types', () => {
  assert.equal(canConnectSockets('IMAGE', 'IMAGE'), true);
  assert.equal(canConnectSockets('VIDEO', 'VIDEO'), true);
  assert.equal(canConnectSockets('PROMPT', 'IMAGE'), false);
  assert.equal(canConnectSockets('MOTION', 'GRADE'), false);
});

test('workflow JSON export and import round-trip cleanly', () => {
  const original = STARTER_WORKFLOWS[1];
  const json = exportWorkflowToJson(original);
  const restored = importWorkflowFromJson(json);
  assert.equal(restored.id, original.id);
  assert.equal(restored.name, original.name);
  assert.equal(restored.nodes.length, original.nodes.length);
  assert.equal(restored.edges.length, original.edges.length);
});

test('prompt parser extracts deterministic scene moods and atmosphere', () => {
  const rainScene = parsePromptScene('Quiet rainy lantern alley in Kyoto at night', 'editorial');
  assert.equal(rainScene.suggestedAtmosphere, 'rain');
  assert.equal(rainScene.hasLanternsOrLights, true);
  assert.equal(rainScene.sceneBeats.length, 3);

  const alpineScene = parsePromptScene('Quiet alpine ridge over a mirror lake at dusk, soft amber alpenglow', 'atmospheric');
  assert.equal(alpineScene.hasFoliage, false);
  assert.equal(alpineScene.hasLanternsOrLights, false);
  assert.equal(alpineScene.hasWater, true);

  const desertScene = parsePromptScene('Minimalist brutalist concrete pavilion in desert dunes', 'architectural');
  assert.equal(desertScene.hasArchitecture, true);
  assert.equal(desertScene.mood, 'dramatic');
});

test('deterministic seed hashing and prompt enhancement stay stable', () => {
  assert.equal(hashStringToSeed('alpine lake'), hashStringToSeed('alpine lake'));
  assert.notEqual(hashStringToSeed('alpine lake'), hashStringToSeed('desert dune'));
  const enhanced = buildLocalEnhancedPrompt('Concrete studio', 'architectural');
  assert.ok(enhanced.includes('Concrete studio'));
  assert.ok(enhanced.includes('geometric shadows'));
});
