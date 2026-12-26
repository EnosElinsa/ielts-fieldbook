import { NavLink, useLocation } from 'react-router-dom';
import { VocabularyLink as Link } from './VocabularyRouteLink';
import '../../styles/vocabulary.css';

export function VocabularyNavigation() {
  const { pathname } = useLocation();
  const inStudy = pathname === '/vocabulary/study';
  return (
    <nav className="vocabulary-tabs" aria-label="Vocabulary views">
      {[
        ['/vocabulary', 'Overview'],
        ['/vocabulary/learn', 'Learn'],
        ['/vocabulary/wordbooks', 'Wordbooks'],
        ['/vocabulary/review', 'Review'],
        ['/vocabulary/words', 'My words'],
        ['/vocabulary/history', 'History'],
      ].map(([path, title]) =>
        inStudy && path === '/vocabulary/wordbooks' ? (
          <Link key={path} to={path} aria-current="page" className="is-active">
            {title}
          </Link>
        ) : (
          <NavLink
            key={path}
            to={path}
            end={path === '/vocabulary'}
            className={({ isActive }) => (isActive ? 'is-active' : undefined)}
          >
            {title}
          </NavLink>
        ),
      )}
    </nav>
  );
}
