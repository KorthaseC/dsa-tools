import { Component, inject, OnInit, ChangeDetectionStrategy, signal } from '@angular/core';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { FooterComponent } from './footer/footer.component';
import { HeaderComponent } from './header/header.component';
import { SeoRouteData, SeoService } from './shared/seo.service';
import { FoundryBridgeService } from './shared/foundry-bridge.service';

/** Layout flags a route can set next to its SEO data. */
interface LayoutRouteData {
  /** Use the whole content area (no 80 % column, no page padding) — e.g. the atlas map. */
  fullBleed?: boolean;
}

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, HeaderComponent, FooterComponent],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit {
  private readonly seo = inject(SeoService);
  private readonly router = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly foundryBridge = inject(FoundryBridgeService);

  protected readonly fullBleed = signal(false);

  public ngOnInit(): void {
    // Also runs on the server: this is what writes title/description/canonical/OG into the
    // prerendered HTML. Resolve once synchronously, because during prerender no NavigationEnd
    // follows — every page would otherwise ship the bare defaults.
    this.applySeo();

    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        map(() => this.getPrimaryRoute().snapshot.data as SeoRouteData & LayoutRouteData)
      )
      .subscribe((data) => {
        this.seo.update(data, this.router.url);
        this.fullBleed.set(!!data.fullBleed);
      });

    // Connects to the Foundry VTT webviewer module when the site is embedded there (no-op otherwise).
    this.foundryBridge.start();
  }

  private applySeo(): void {
    const data = this.getPrimaryRoute().snapshot.data as SeoRouteData & LayoutRouteData;
    this.seo.update(data, this.router.url);
    this.fullBleed.set(!!data.fullBleed);
  }

  private getPrimaryRoute(): ActivatedRoute {
    let route = this.activatedRoute;
    while (route.firstChild) {
      route = route.firstChild;
    }
    return route;
  }
}
