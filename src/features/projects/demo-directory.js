import { projects } from "../../data/projects";
import { demoAccounts } from "../../api/mock";

export const directory = [
  ...demoAccounts.filter(user => ["student", "mentor"].includes(user.role)),
  ...projects[0].members.map((member, index) => ({ ...member, id: "p1-student-" + index, role: "student", grade: "" })),
];

export function seedProjects() {
  return projects.map(project => {
    const members = project.members.map(member => ({ ...member, id: directory.find(person => person.name === member.name).id }));
    members.push({ id: "u1", name: "李明远", role: "成员", avatar: "avatar-user.png" });
    return {
      id: project.id, name: project.name, abstract: project.abstract, type: project.type, field: project.field,
      status: "active", started_at: project.start, owner_id: members[0].id, owner_name: project.owner,
      mentor_id: project.mentor.id, mentor_name: project.mentor.name, members,
      stages: project.milestones.map((milestone, index) => ({
        id: project.id + "-milestone-" + index, kind: "milestone", name: milestone.name,
        due_date: milestone.date, published_at: project.start, revision: 1, materials: [],
        milestone_status: { done: "completed", current: "in_progress" }[milestone.state] || "planned",
      })),
      tasks: project.tasks.map((task, index) => ({
        id: project.id + "-task-" + index, title: task.name, status: "todo",
        assignee_id: members.find(m => m.avatar === task.owner)?.id, due_date: null,
      })),
    };
  });
}
