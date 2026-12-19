{{- define "fleet.secret" -}}
{{- .Values.secretName | default "fleet-dev-secrets" -}}
{{- end -}}

{{- /* One variable from the secret. (dict "root" $ "key" "X" "optional" true) */ -}}
{{- define "fleet.secretEnv" -}}
- name: {{ .key }}
  valueFrom:
    secretKeyRef:
      name: {{ include "fleet.secret" .root }}
      key: {{ .key }}
      {{- if .optional }}
      optional: true
      {{- end }}
{{- end -}}

{{- /* Plain variables from a map. */ -}}
{{- define "fleet.env" -}}
{{- range $k, $v := . }}
- name: {{ $k }}
  value: {{ $v | quote }}
{{- end }}
{{- end -}}

{{- /* A data volume: a folder of the cluster's data volume, or an emptyDir. (dict "root" $ "name" "hub") */ -}}
{{- define "fleet.dataVolume" -}}
- name: data
  {{- if .root.Values.dataPath }}
  # Directory, not DirectoryOrCreate: missing data must stop the pod, never start an empty Fleet in its place.
  hostPath: { path: {{ .root.Values.dataPath }}/{{ .name }}, type: Directory }
  {{- else }}
  emptyDir: {}
  {{- end }}
{{- end -}}

{{- /* One copy at a time, stopped before the next starts: each owns SQLite files or a database's folder. */ -}}
{{- define "fleet.single" -}}
replicas: 1
revisionHistoryLimit: 3
strategy: { type: Recreate }
{{- end -}}

{{- /* Fleet's own containers: uid 1000, no privilege to gain. */ -}}
{{- define "fleet.podSecurity" -}}
automountServiceAccountToken: false
# Off, or Kubernetes adds variables such as HUB_PORT=tcp://... for every service.
enableServiceLinks: false
# The keeper gives what it runs 25 s to stop, and needs a moment more for itself.
terminationGracePeriodSeconds: 45
{{- end -}}
