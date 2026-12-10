# Shareable company reference

English | [中文](README.zh.md)

Use these organization and process definitions when configuring another installation. The reference preserves nine departments, six employees and fourteen workflow templates. Choose model connections and account credentials in that installation.

## Contents

| File | Content |
| --- | --- |
| [team-template.json](team-template.json) | Department identities and responsibilities, employee roles and instructions, skill names, and workflow definitions |
| [workflows/](workflows/) | One BPMN document per template, using the template identifier as its filename |

The JSON uses `format: "dsh-company-template-reference"` and `version: 1`. It is a reference document with model selections omitted. The current team interface has no arbitrary JSON-file importer; do not mount this file as `cordis.yml` or pass it directly as runtime team settings. The saved manager object is empty, and the reference adds no company or department-profile settings.

## Configure an installation

1. Configure your own model provider and credentials in the installation's settings.
2. In **Team management → Departments**, create the departments and employees from the JSON reference. Copy their responsibilities, roles, descriptions and instructions, assign department leads, and choose a model for every employee.
3. Install the skills listed for each employee from the sources you trust. This reference contains skill names, descriptions and enabled states; it does not distribute skill files or install plugins. Check each upstream license before copying its files.
4. In **Workflows**, import a document from `workflows/` and inspect its nodes in the BPMN editor. Select the corresponding departments in the node properties before saving.
5. Review the deliverables, confirmation points and workspace write scopes against your project, then validate and save the template.

New departments receive new identifiers, and BPMN import creates a new template. The original identifiers and versions in the JSON remain reference information. Four workflow documents contain original department references; the editor does not automatically match those references to newly created departments by name.

## Sharing policy

Employee entries preserve `id`, `name`, `role`, `description`, `instructions`, `departmentId`, `enabled` and skill metadata. Department entries preserve `id`, `name`, `responsibilities` and an existing `leaderMemberId`. Templates preserve `id`, `name`, `version` and `xml`; the standalone BPMN files contain the same XML.

Model bindings, providers, context budgets, avatars, MCP connection parameters and embedded skill files are excluded. Account databases, installation codes, credentials, environment files, local profiles, private resource paths, conversations, tasks, caches and attachments are outside this reference. Instructions and BPMN documentation are free text; review changes to them before sharing an edited reference.
