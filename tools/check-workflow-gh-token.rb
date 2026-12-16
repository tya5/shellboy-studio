# frozen_string_literal: true

require 'yaml'

# Inspect run blocks, not descriptions or comments. This is a guard for the
# known direct API consumers, not a shell interpreter or a call-graph audit.
consumer = /(?:^|[;&|()]\s*|\s)(?:gh(?:\.exe)?\s|[^\s]*\bdesktop_services\.py\b)|https:\/\/api\.github\.com\b/
paths = ARGV.empty? ? Dir.glob(File.expand_path('../.github/workflows/*.{yml,yaml}', __dir__)).sort : ARGV
abort 'No workflow files to check' if paths.empty?
missing = paths.flat_map do |path|
  workflow = YAML.safe_load(File.read(path), aliases: true)
  workflow.fetch('jobs').flat_map do |name, job|
    Array(job['steps']).each_with_index.map do |step, index|
      next unless step['run'].is_a?(String) && step['run'].each_line.any? { |line| !line.lstrip.start_with?('#') && consumer.match?(line) }

      env = [workflow, job, step].reduce({}) { |scope, level| scope.merge(level.fetch('env', {})) }
      next unless env['GH_TOKEN'].to_s.strip.empty?

      "#{path}: #{name} / #{step['name'] || "step #{index + 1}"} needs GH_TOKEN"
    end.compact
  end
end
abort missing.join("\n") unless missing.empty?
