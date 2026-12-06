import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import type { Goal, Project } from '../../types/domain';
import './projects.css';

interface ProjectsViewProps {
  projects: Project[];
  goals: Goal[];
  onOpenProject: (project: Project) => void;
  onNewProject: () => void;
}

export function ProjectsView({
  projects,
  goals,
  onOpenProject,
  onNewProject,
}: ProjectsViewProps) {
  return (
    <section className="project-grid">
      {projects.length ? (
        projects.map((project, index) => (
          <button
            className="project-card"
            key={project.id}
            onClick={() => onOpenProject(project)}
          >
            <span
              className={`project-card__art project-card__art--${index % 3}`}
            >
              <span>{project.name.slice(0, 1).toUpperCase()}</span>
            </span>
            <span className="project-card__content">
              <strong>{project.name}</strong>
              <small>{project.description || 'No description yet'}</small>
              <span className="project-card__footer">
                {project.goalId ? `Goal: ${goals.find((goal) => goal.id === project.goalId)?.title ?? 'Associated'}` : 'Independent project'} <b>·</b> Open project <b>→</b>
              </span>
            </span>
          </button>
        ))
      ) : (
        <div className="empty-wide">
          <EmptyState
            icon="▦"
            title="Every big thing starts somewhere"
            body="Create your first project and start building momentum."
            action={
              <Button onClick={onNewProject}>Create your first project</Button>
            }
          />
        </div>
      )}
    </section>
  );
}
