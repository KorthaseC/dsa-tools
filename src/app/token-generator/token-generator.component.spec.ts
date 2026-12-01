import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TokenGeneratorComponent } from './token-generator.component';

describe('TokenGeneratorComponent', () => {
  let component: TokenGeneratorComponent;
  let fixture: ComponentFixture<TokenGeneratorComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TokenGeneratorComponent],
    }).compileComponents();

    fixture = TestBed.createComponent(TokenGeneratorComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should start with the upload, the tool that changes nothing and an empty history', () => {
    expect(component.imageLoaded).toBeFalse();
    expect(component.tool).toBe('view');
    expect(component.canUndo).toBeFalse();
    expect(component.canRedo).toBeFalse();
  });

  it('should set the brush size finely at the small end and keep it within its limits', () => {
    component.setBrushSize(0, true);
    expect(component.brushSize).toBe(component.brushSizes.min);
    component.setBrushSize(100, true);
    expect(component.brushSize).toBe(component.brushSizes.max);
    // A tenth of the slider near its start changes the size by a few units only.
    component.setBrushSize(10, true);
    expect(component.brushSize).toBeLessThan(5);
    component.setBrushSize(7);
    expect(component.brushSize).toBe(7);
    expect(component.brushSlider).toBeCloseTo(25, 0);
    component.setBrushSize(100000);
    expect(component.brushSize).toBe(component.brushSizes.max);
  });

  it('sizes the brush with minus, but leaves Ctrl + minus to the browser, which zooms the page', () => {
    component.imageLoaded = true;
    component.setBrushSize(50);
    const zoom = new KeyboardEvent('keydown', { key: '-', ctrlKey: true, cancelable: true });
    component.onKeyDown(zoom);
    expect(zoom.defaultPrevented).toBeFalse();
    expect(component.brushSize).toBe(50);

    const smaller = new KeyboardEvent('keydown', { key: '-', cancelable: true });
    component.onKeyDown(smaller);
    expect(smaller.defaultPrevented).toBeTrue();
    expect(component.brushSize).toBe(45);
  });

  it('closes the brush menu with Escape and stays in the tool', () => {
    component.imageLoaded = true;
    component.setTool('mask');
    component.quickMenu = { left: 10, right: null, top: 10, bottom: null, at: [100, 100] };
    component.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(component.quickMenu).toBeNull();
    expect(component.tool).toBe('mask');
  });

  it('offers no fill with »Automatik« and explains filling while the paint bucket is chosen', () => {
    const fill = (): boolean | undefined => component.tipChoices.find((option) => option.value === 'fill')?.disabled;
    expect(fill()).toBeFalsy();
    component.maskMode = 'auto';
    expect(fill()).toBeTrue();

    const mask = component.tools.find((entry) => entry.id === 'mask')!;
    expect(component.helpOf(mask)).not.toContain('Füllen');
    component.brushTip = 'fill';
    expect(component.helpOf(mask)).toContain('Füllen');
  });

  it('leaves the keys to a focused select, which searches as you type', () => {
    component.imageLoaded = true;
    const select = document.createElement('span');
    select.setAttribute('role', 'combobox');
    document.body.appendChild(select);
    select.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
    select.remove();
    expect(component.tool).toBe('view');
  });
});
