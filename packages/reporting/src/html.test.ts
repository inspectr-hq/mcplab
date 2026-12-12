import { expect, it } from 'vitest';
import { aggregateResults, renderSummaryMarkdown } from '@inspectr/mcplab-core';
import { renderHtml } from './html.js';

it('labels server sets and uses distinct detail anchors for repeated scenarios', () => {
  const result = aggregateResults({
    runId: 'one',
    timestamp: '',
    configHash: '',
    cliVersion: '',
    scenarioRuns: [{ scenario_id: 's', agent: 'a', runs: [] }]
  });
  result.metadata.server_variants = [
    { id: 'A', label: 'Baseline' },
    { id: 'B', label: 'Candidate' }
  ];
  result.scenarios = ['A', 'B'].map((variant) => ({
    ...result.scenarios[0],
    server_variant: variant
  }));
  const html = renderHtml(result);
  expect(html).toContain('Baseline');
  expect(html).toContain('Candidate');
  const anchors = [...html.matchAll(/<section id="([^"]+)" class="scenario">/g)].map(
    (match) => match[1]
  );
  expect(new Set(anchors).size).toBe(2);
  expect(renderSummaryMarkdown(result)).toContain('Server set');
});

it('summarizes resource and skill checks per scenario', () => {
  const result = aggregateResults({
    runId: 'one',
    timestamp: '',
    configHash: '',
    cliVersion: '',
    scenarioRuns: [{ scenario_id: 's', agent: 'a', runs: [] }]
  });
  const skill = 'skill://issue-triage/SKILL.md';
  const label = `Required skill · ${skill} (tracker)`;
  const run = (status: 'passed' | 'failed' | 'not_evaluated') =>
    ({ check_results: [{ type: 'required_skill', label, status }] }) as any;
  result.scenarios[0] = {
    ...result.scenarios[0],
    eval: { skill_constraints: { required_skills: [{ uri: skill, server: 'tracker' }] } },
    runs: [run('passed'), run('failed'), run('not_evaluated')]
  };
  const html = renderHtml(result);
  expect(html).toContain('Resource and skill checks');
  expect(html).toContain(
    `<tr><td>Required skill · skill://issue-triage/SKILL.md (tracker)</td><td>1</td><td>1</td><td>1</td></tr>`
  );

  result.scenarios[0] = { ...result.scenarios[0], eval: undefined, runs: [] };
  expect(renderHtml(result)).not.toContain('Resource and skill checks');
});
