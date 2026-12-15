// Harness library · `topology/`: this sub-component's door (the map of skills and domains, a harness's declaration and
// its pin, competence estimated from outcomes, and what the map covers). A file of another sub-component imports from
// here and from no other file of this folder (G-FCA [doors]); the files of this folder import one another directly. Every
// line is a re-export. What it is and what verifies it: README.md.
export { ANY, covers, fit, inside, inTaxonomy, leaves, type Region, region, regionKey, type Taxonomy, taxonomyErrors } from './taxonomy.ts';
export { type Author, type Declaration, declarationErrors, pinOf, unpinned } from './declare.ts';
export { type Beta, type Competence, competence, type CompetenceTable, DECLARED_PRIOR, mean, observations, optimistic } from './competence.ts';
export { type Coverage, coverage, fitOf, resemblance, words } from './coverage.ts';
