import { TestBed } from '@angular/core/testing';
import { SpecialAbilitiesComponent } from './special-abilities.component';
import { ALL_SPECIAL_ABILITIES } from '../../../../constants/special-ability.const';
import { createEmptyCharacter } from '../../../../models/base-creation.model';
import { CharacterStateService } from '../../../../services/character-state.service';

describe('SpecialAbilitiesComponent — free-text detail per option (Füchsisch)', () => {
  let component: SpecialAbilitiesComponent;
  let state: CharacterStateService;
  const sa = (name: string) => ALL_SPECIAL_ABILITIES.find((s) => s.name === name);

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SpecialAbilitiesComponent] }).compileComponents();
    component = TestBed.createComponent(SpecialAbilitiesComponent).componentInstance;
    state = TestBed.inject(CharacterStateService);
    state.character.set(createEmptyCharacter());
  });

  it('asks for a city only for regional Füchsisch, not for the general one', () => {
    expect(component.detailLabel({ name: 'fuechsisch', param: 'regional' }, sa('fuechsisch'))).toBe('Region / Stadt');
    expect(component.detailLabel({ name: 'fuechsisch', param: 'allgemein' }, sa('fuechsisch'))).toBeNull();
    expect(component.detailLabel({ name: 'fuechsisch', param: '' }, sa('fuechsisch'))).toBeNull();
  });

  it('keeps asking for the Anwendungsgebiet of a Fertigkeitsspezialisierung, talent chosen or not', () => {
    const spez = sa('fertigkeitsspezialisierung');
    expect(component.detailLabel({ name: 'fertigkeitsspezialisierung', param: '' }, spez)).toBe('Anwendungsgebiet');
    expect(component.detailLabel({ name: 'fertigkeitsspezialisierung', param: 'Etikette' }, spez)).toBe('Anwendungsgebiet');
  });

  it('drops the city when regional Füchsisch becomes general, and keeps it the other way round', () => {
    state.updateSpecialAbilities('general', () => [{ name: 'fuechsisch', param: 'regional', area: 'Gareth' }]);
    component.setParam('general', 0, 'allgemein');
    const general = state.picks().specialAbilities.general[0];
    expect(general.param).toBe('allgemein');
    expect(general.area).toBeUndefined();

    state.updateSpecialAbilities('general', () => [{ name: 'fuechsisch', param: 'regional', area: 'Gareth' }]);
    component.setParam('general', 0, 'regional');
    expect(state.picks().specialAbilities.general[0].area).toBe('Gareth');
  });
});

describe('SpecialAbilitiesComponent — Anwendungsgebiet suggestions', () => {
  let component: SpecialAbilitiesComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [SpecialAbilitiesComponent] }).compileComponents();
    component = TestBed.createComponent(SpecialAbilitiesComponent).componentInstance;
  });

  const labels = (param?: string) => component.areaOptions({ name: 'fertigkeitsspezialisierung', param }).map((o) => o.label);

  it('offers the application areas of the talent chosen in param', () => {
    expect(labels('Etikette')).toEqual(['Benehmen', 'Klatsch & Tratsch', 'Leichte Unterhaltung', 'Mode', 'Heraldik & Stammbäume', 'Poesie', 'Dienen & Gehorchen']);
  });

  it('tolerates the raw ": Gebiet" suffix a profession grant carries', () => {
    expect(labels('Etikette: Gebiet')).toEqual(labels('Etikette'));
  });

  it('matches the talent regardless of case and umlaut spelling', () => {
    // Talent ids ARE their German labels, so both sides go through normName.
    expect(labels('korperbeherrschung')).toEqual(labels('Körperbeherrschung'));
    expect(labels('korperbeherrschung').length).toBeGreaterThan(0);
  });

  it('returns nothing for an unset or unknown talent (the field stays editable)', () => {
    expect(labels(undefined)).toEqual([]);
    expect(labels('')).toEqual([]);
    expect(labels('Gibtsnicht')).toEqual([]);
  });

  it('offers the backfilled areas of Heilkunde Krankheiten', () => {
    // The generator used to lose this list entirely: the PDF has three `["", ]` rows, which made the
    // whole field parse as a string instead of an array.
    const found = labels('Heilkunde Krankheiten');
    expect(found.length).toBe(46);
    expect(found).toContain('Zorganpocken');
    expect(found.some((l) => !l.trim())).toBe(false); // no nameless leftovers
  });
});
