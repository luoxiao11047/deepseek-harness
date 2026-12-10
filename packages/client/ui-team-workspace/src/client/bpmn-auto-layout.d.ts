/** The BPMN XML-to-diagram entry point of bpmn-auto-layout. */
declare module 'bpmn-auto-layout' {
  export function layoutProcess(xml: string): Promise<string>
}
