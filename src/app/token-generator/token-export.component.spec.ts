import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TokenExportComponent } from './token-export.component';
import { DEFAULT_TOKEN_STYLE, TOKEN_EXPORT_SIZE, type TokenScene } from './token-model';

describe('TokenExportComponent', () => {
  let component: TokenExportComponent;
  let fixture: ComponentFixture<TokenExportComponent>;
  const scene: TokenScene = { source: null, coin: null, layout: { x: 0, y: 0, scale: 1 }, style: { ...DEFAULT_TOKEN_STYLE } };

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [TokenExportComponent] }).compileComponents();
    fixture = TestBed.createComponent(TokenExportComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('scene', scene);
    fixture.componentRef.setInput('name', 'held_token');
    fixture.detectChanges();
  });

  it('starts without a generated token and with the suggested file name', () => {
    expect(component.generated()).toBeNull();
    expect(component.fileName()).toBe('held_token');
  });

  it('generates the token at export size in the chosen format', () => {
    component.generate();
    const generated = component.generated()!;
    expect(generated.canvas.width).toBe(TOKEN_EXPORT_SIZE);
    expect(generated.format).toBe('png');
    expect(generated.url.startsWith('data:image/png')).toBeTrue();
  });

  it('falls back to a default when the file name is emptied', () => {
    component.fileName.set('   ');
    component.confirmName();
    expect(component.fileName()).toBe('token');
  });

  it('offers the animation only where the browser can record WebM', () => {
    spyOn(MediaRecorder, 'isTypeSupported').and.returnValue(false);
    expect(TestBed.createComponent(TokenExportComponent).componentInstance.canRecord).toBeFalse();
  });

  it('takes over a new suggested name', () => {
    component.fileName.set('eigener_name');
    fixture.componentRef.setInput('name', 'anderes_bild_token');
    fixture.detectChanges();
    expect(component.fileName()).toBe('anderes_bild_token');
  });
});
