const WIKI = 'https://de.wiki-aventurica.de';

/** Link to a Wiki Aventurica article by its exact title. */
export function wikiArticleUrl(title: string): string {
  return `${WIKI}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}

/**
 * Link to a Wiki Aventurica search. MediaWiki opens the article directly when one has exactly this
 * title, and lists matches otherwise — right for names whose article title is not known.
 */
export function wikiSearchUrl(term: string): string {
  return `${WIKI}/index.php?search=${encodeURIComponent(term)}`;
}
